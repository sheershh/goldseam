"""Independent attempts that have to convince each other.

One attempt can fool itself: it guesses a detail the issue never mentioned, writes that
guess into its test, and bends the code until the test passes. A second attempt, which
knows nothing of the first, rarely makes the same guess. So a fix is only called verified
when it also passes a test that a different attempt wrote. Plain code does the counting.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass, field

from .agent import Agent, Attempt, Limits
from .github import Issue
from .llm import LLM, LLMError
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
            votes[n] += _passes(work, emit, done, other)
            votes[other.n] += _passes(work, emit, other, done)
        if max(votes.values()) > 0:
            break
    _decide(out, votes, tries)


def _passes(work: Workspace, emit: Callable, fix: Attempt, exam: Attempt) -> bool:
    work.reset()
    work.apply(fix.patch)
    ok = work.passes(exam.test)
    emit("cross", patch=fix.n, test=exam.n, ok=ok)
    return ok


def _decide(out: Outcome, votes: dict[int, int], tries: int) -> None:
    made = {a.n: a for a in out.attempts}
    if votes:
        # Most agreement first, then the smallest change.
        best = made[max(votes, key=lambda n: (votes[n], -len(made[n].patch)))]
        out.winner, out.patch, out.test = best.n, best.patch, best.test
        if tries == 1:
            out.verdict, out.reason = "verified", best.reason
        elif votes[best.n]:
            out.verdict = "verified"
            out.reason = "The fix passes every check, and also passes a test written by a separate attempt."
        else:
            out.verdict = "unconfirmed"
            out.reason = (
                "Only one attempt found a fix that passes its own checks, so nothing backs it up."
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
