"""Independent attempts that have to convince each other.

One attempt can fool itself: it guesses a detail the issue never mentioned, writes that
guess into its test, and bends the code until the test passes. A second attempt, which
knows nothing of the first, rarely makes the same guess. So a fix is only called verified
when it also passes a test that a different attempt wrote, and when it does not change calls that
used to work and that the other attempt left alone. Plain code does the counting.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import asdict, dataclass, field

from .agent import Agent, Attempt, Limits
from .github import Issue
from .llm import LLM, LLMError
from .neighbours import Neighbours, disagreements, examples, say, summary
from .workspace import Workspace


@dataclass
class Outcome:
    verdict: str  # verified | unconfirmed | reproduced | unproven | error
    reason: str
    patch: str = ""
    test: str = ""
    summary: str = ""
    winner: int = 0
    attempts: list[Attempt] = field(default_factory=list)
    steps: int = 0
    seconds: float = 0
    tokens_in: int = 0
    tokens_out: int = 0
    baseline_passed: int = 0
    tried: int = 0  # nearby calls made to the code before and after the fix
    changes: list[dict] = field(default_factory=list)  # a few that worked before and now give something else
    changed: int = 0  # how many there were


def solve(
    issue: Issue,
    work: Workspace,
    llm: LLM,
    on_event: Callable[[dict], None],
    limits: Limits | None = None,
    tries: int = 3,
    second: LLM | None = None,
) -> Outcome:
    """`second` makes every other attempt. Two different models are less likely to share a mistake."""
    started = time.monotonic()

    def emit(kind: str, **data: object) -> None:
        on_event({"t": round(time.monotonic() - started, 2), "kind": kind, **data})

    out = Outcome("error", "")
    try:
        files = prepare(work, emit)
        out.baseline_passed = len(work.baseline.passed)
        _attempts(issue, work, [llm, second or llm], emit, limits, tries, files, out)
    except (LLMError, RuntimeError) as exc:
        out.verdict, out.reason = "error", str(exc)[:400]
    out.steps = sum(a.steps for a in out.attempts)
    if out.patch:
        out.summary = _summarise(issue, llm, out.patch)
    out.seconds = round(time.monotonic() - started, 1)
    used = [llm, second] if second else [llm]
    out.tokens_in, out.tokens_out = sum(m.tokens_in for m in used), sum(m.tokens_out for m in used)
    emit("verdict", verdict=out.verdict, reason=out.reason, summary=out.summary, winner=out.winner)
    return out


def prepare(work: Workspace, emit: Callable) -> list[dict]:
    emit("stage", stage="prepare")
    work.checkout()
    files = work.source_files()
    emit("files", files=files[:60])
    work.install()
    work.box.cut_network()
    emit("sealed")
    base = work.measure_baseline()
    emit("baseline", passed=len(base.passed), failed=len(base.failed))
    return files


def _attempts(issue, work, models, emit, limits, tries, files, out) -> None:
    votes: dict[int, int] = {}
    clashes: dict[int, int] = {}
    nearby: dict[int, tuple] = {}
    for n in range(1, tries + 1):
        work.reset()
        emit("attempt", n=n)
        done = Agent(issue, work, models[(n - 1) % 2], emit, limits, files).run()
        done.n = n
        out.attempts.append(done)
        emit("attempt_end", n=n, verdict=done.verdict, reason=done.reason)
        if done.verdict != "verified":
            if limits and limits.tight and not votes and n == tries - 1 and tries > 2:
                break  # one attempt is left, and it takes two that agree
            continue
        votes[n] = 0
        for other in [a for a in out.attempts if a.verdict == "verified" and a.n != n]:
            passed = {n: _passes(work, emit, done, other), other.n: _passes(work, emit, other, done)}
            if not any(passed.values()):
                continue
            stray = _strays(work, emit, other, done, nearby)
            for one, ok in passed.items():
                votes[one] += ok and not stray[one]
                clashes[one] = clashes.get(one, 0) + (stray[one] if ok else 0)
        if max(votes.values()) > 0:
            break
    _decide(out, votes, tries, clashes)
    if out.patch and out.winner in nearby:
        out.tried, changes = nearby[out.winner]
        out.changed, out.changes = len(changes), [asdict(c) for c in examples(changes)]


def _passes(work: Workspace, emit: Callable, fix: Attempt, exam: Attempt) -> bool:
    work.reset()
    work.apply(fix.patch)
    ok = work.passes(exam.test)
    emit("cross", patch=fix.n, test=exam.n, ok=ok)
    return ok


def _strays(work: Workspace, emit: Callable, a: Attempt, b: Attempt, nearby: dict) -> dict[int, int]:
    """For each of two fixes, how many calls that used to work it treats in a way the other one does not support."""
    try:
        near = Neighbours(work, [a.patch, b.patch], [a.test, b.test])
        before, (one, two) = near.watch([a.patch, b.patch])
    except RuntimeError as exc:
        emit("alike", one=a.n, two=b.n, tried=0, ok=True, reason=str(exc)[:200])
        return {a.n: 0, b.n: 0}
    split = disagreements(before, one, two)
    for n, seen in ((a.n, one), (b.n, two)):
        nearby[n] = summary(before, seen)
    stray = {a.n: len(split["one"]), b.n: len(split["two"])}
    if not any(stray.values()):
        # Neither went its own way elsewhere, so nothing says which of their two answers is the right one.
        stray = dict.fromkeys(stray, len(split["both"]))
    shown = [
        {"call": before[i][0][:300], "before": say(before[i])[:300], "one": say(one[i])[:300], "two": say(two[i])[:300]}
        for part in split.values()
        for i in sorted(part, key=lambda i: len(before[i][0]))[:2]
    ]
    emit(
        "alike", one=a.n, two=b.n, tried=nearby[a.n][0], ok=not any(stray.values()),
        only_one=len(split["one"]), only_two=len(split["two"]), both=len(split["both"]), examples=shown,
    )  # fmt: skip
    return stray


def _decide(out: Outcome, votes: dict[int, int], tries: int, clashes: dict[int, int]) -> None:
    made = {a.n: a for a in out.attempts}
    if votes:
        # Most agreement first, then the smallest change.
        best = made[max(votes, key=lambda n: (votes[n], -clashes.get(n, 0), -len(made[n].patch)))]
        out.winner, out.patch, out.test = best.n, best.patch, best.test
        if tries == 1:
            out.verdict, out.reason = "verified", best.reason
        elif votes[best.n]:
            out.verdict = "verified"
            out.reason = "The fix passes every check, and also passes a test written by a separate attempt."
        else:
            out.verdict = "unconfirmed"
            out.reason = (
                "Separate attempts pass each other's tests, but they treat some calls that used to work differently, "
                "so at least one of them breaks something."
                if any(clashes.values())
                else "Only one attempt found a fix that passes its own checks, so nothing backs it up."
                if len(votes) == 1
                else "Separate attempts found different fixes, and none passes another attempt's test."
            )
        return
    # The attempt that got furthest speaks for the run.
    rank = ["error", "unproven", "reproduced"]
    best = max(out.attempts, key=lambda a: rank.index(a.verdict))
    out.winner, out.verdict, out.reason, out.test = best.n, best.verdict, best.reason, best.test


def _summarise(issue: Issue, llm: LLM, patch: str) -> str:
    ask = (
        f"Issue: {issue.title}\n\nPatch:\n{patch[:5000]}\n\n"
        "In two or three plain sentences, say what caused the bug and what the patch changes. No headings."
    )
    try:
        return llm.chat([{"role": "user", "content": ask}], max_tokens=2500).text[:900]
    except LLMError:
        return ""
