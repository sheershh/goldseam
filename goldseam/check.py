"""Checks a fix that somebody else wrote: a person, or any AI tool.

The model writes tests from the issue alone. It is never shown the fix, so the fix cannot
talk it into agreeing. Ordinary code then runs those tests, and the project's own suite,
against the fix and decides.
"""

from __future__ import annotations

import posixpath
import re
import time
from collections.abc import Callable
from dataclasses import asdict, dataclass, field

from .agent import Agent, Attempt, Limits
from .github import Issue
from .jury import prepare
from .llm import LLM, LLMError
from .neighbours import Neighbours, examples
from .workspace import Workspace, is_test_path

NEEDED = 2  # separate tests that have to agree
FILE = re.compile(r'^diff --git (?:"?a/(.+?)"?) (?:"?b/(.+?)"?)$')
INSTALLS = re.compile(r"(^|/)(pyproject\.toml|setup\.(py|cfg)|requirements[^/]*\.txt)$")


@dataclass
class Exam:
    """How one independent test went once the fix was applied."""

    n: int
    code: str
    ok: bool
    before: str = ""  # why it failed on the original code
    after: str = ""  # why it still fails with the fix
    cases: dict[str, bool] = field(default_factory=dict)  # each test function in it, and whether it passes now
    gained: list[str] = field(default_factory=list)  # those that failed on the original code and pass now


@dataclass
class Report:
    verdict: str  # holds | fails | unclear | error
    reason: str
    exams: list[Exam] = field(default_factory=list)
    broke: list[str] = field(default_factory=list)
    review: list[str] = field(default_factory=list)  # failures in tests the fix itself changed
    notes: list[str] = field(default_factory=list)
    detail: str = ""
    tried: int | None = None  # nearby calls made before and after the fix; None when that was not done
    changed: int = 0
    changes: list[dict] = field(default_factory=list)


def split(patch: str) -> tuple[str, list[str], list[str]]:
    """The part of a patch that touches source code, then the source paths and the test paths."""
    source, sources, tests, keep = [], [], [], False
    for line in patch.splitlines(keepends=True):
        if match := FILE.match(line.rstrip("\r\n")):
            old, new = match[1], match[2]
            keep = not (is_test_path(new) or is_test_path(old))
            (sources if keep else tests).append(new)
        if keep:
            source.append(line)
    return "".join(source), sources, tests


def write_exams(
    issue: Issue,
    work: Workspace,
    llm: LLM,
    emit: Callable,
    limits: Limits | None,
    files: list,
    numbers: range,
    needed: int,
    second: LLM | None = None,
) -> list[Attempt]:
    """Tests that fail on the original code, each from an attempt that knows nothing of the others."""
    done: list[Attempt] = []
    for n in numbers:
        work.reset()
        emit("attempt", n=n)
        exam = Agent(issue, work, llm if n % 2 or not second else second, emit, limits, files, goal="test").run()
        exam.n = n
        done.append(exam)
        emit("attempt_end", n=n, verdict=exam.verdict, reason=exam.reason)
        if len(proven(done)) == needed:
            break
    return done


def proven(exams: list[Attempt]) -> list[Attempt]:
    return [e for e in exams if e.verdict == "proven"]


def grade(work: Workspace, patch: str, attempts: list[Attempt], emit: Callable) -> Report:
    """Marks one fix. No model takes part in this."""
    exams = proven(attempts)
    source, sources, tests = split(patch)
    if not source.strip():
        return Report("error", "The fix does not change any source file." if tests else "The fix is not a git diff.")
    work.reset()
    before = [work.sit(exam.test) for exam in exams]
    try:
        work.apply(source)
    except RuntimeError as exc:
        return Report("error", f"The fix could not be applied to the original code. {exc}"[:400])
    results = []
    for exam, old in zip(exams, before, strict=True):
        run = work.sit(exam.test)
        ok = bool(run.passed) and not run.failed
        after = "" if ok else next(iter(run.failed.values()), run.out)[-1500:]
        cases = {_short(n): n in run.passed for n in sorted(run.passed | run.failed.keys())}
        gained = sorted(_short(n) for n in old.failed.keys() & run.passed)
        results.append(Exam(exam.n, exam.test, ok, exam.evidence, after, cases, gained))
        emit("exam", test=exam.n, ok=ok, detail=after)
    lost, suite = work.regressions(confirm=True)
    review = [name for name in lost if _changed(name, tests)]
    broke = [name for name in lost if name not in review]
    emit("suite", broke=broke[:20], review=review[:20], kept=len(work.baseline.passed) - len(lost))
    report = Report("unclear", "", results, broke, review)
    if any(INSTALLS.search(path) for path in sources):
        report.notes.append("The fix changes how the project is installed. It was not reinstalled for this check.")
    if not work.baseline.passed:
        report.notes.append("None of the project's own tests passed before the fix, so they could not show a break.")
    if suite.code == 124:
        report.reason = "The project's tests did not finish in time with the fix applied."
        report.broke = report.review = []
        return report
    report.detail = "\n".join(suite.failed.get(name, f"{name} did not run")[-900:] for name in broke[:3])
    report.verdict, report.reason = _decide(results, broke, len(work.baseline.passed) - len(lost))
    return report


def _decide(exams: list[Exam], broke: list[str], kept: int) -> tuple[str, str]:
    if broke:
        return "fails", f"{len(broke)} of the project's tests passed before the fix and fail with it."
    if len(exams) < NEEDED:
        return "unclear", f"Only {len(exams)} of the {NEEDED} tests needed could be written for this issue."
    good = sum(e.ok for e in exams)
    bad = len(exams) - good
    if good >= NEEDED:
        note = f" {bad} other test does not." if bad else ""
        return (
            "holds",
            f"{good} separate tests of the bug pass with the fix, and so do {kept} of the project's tests.{note}",
        )
    # Only a break in the project's own tests rejects a fix. In both benchmark runs the model's tests
    # failed far more right fixes than wrong ones, so their failures are something to read, not a verdict.
    if bad >= NEEDED:
        some = "The fix does part of what the issue asks. " if any(e.gained for e in exams if not e.ok) else ""
        return "unclear", (
            f"{some}{bad} of the {len(exams)} separate tests of the bug still fail with the fix applied. "
            "Either the fix is wrong or those tests ask for too much, so read them before deciding."
        )
    return "unclear", "The separate tests disagree about whether the bug is gone."


def _beside(work: Workspace, source: str, exams: list[Attempt], report: Report, emit: Callable) -> None:
    """Lists what else the fix changes. It informs the reader and never alters the verdict."""
    emit("stage", stage="beside")
    try:
        found = Neighbours(work, [source], [e.test for e in exams]).compare(source)
    except RuntimeError:
        return
    report.tried, report.changed = found.tried, len(found.changes)
    report.changes = [asdict(c) for c in examples(found.changes)]
    emit("beside", tried=report.tried, changed=report.changed)


def _short(name: str) -> str:
    return name.rpartition("::")[2]


def _changed(name: str, tests: list[str]) -> bool:
    """Whether a pytest name belongs to a test file, or a test folder's shared files, that the fix edits."""
    module = name.partition("::")[0]
    for path in tests:
        stem = path.removesuffix(".py").replace("/", ".")
        base = posixpath.basename(path)
        if path.endswith(".py") and base != "conftest.py":
            if module == stem or module.startswith(stem + "."):
                return True
        else:
            folder = posixpath.dirname(path).replace("/", ".")
            if not folder or module.startswith(folder + "."):
                return True
    return False


def check(
    issue: Issue,
    patches: dict[str, str],
    work: Workspace,
    llm: LLM,
    on_event: Callable[[dict], None],
    limits: Limits | None = None,
    tries: int = 3,
    second: LLM | None = None,
) -> dict:
    """Writes the tests once, then marks every fix with them."""
    started = time.monotonic()

    def emit(kind: str, **data: object) -> None:
        on_event({"t": round(time.monotonic() - started, 2), "kind": kind, **data})

    exams: list[Attempt] = []
    reports: dict[str, Report] = {}
    try:
        files = prepare(work, emit)
        exams = write_exams(issue, work, llm, emit, limits, files, range(1, tries + 1), NEEDED, second)
        errors = [e.reason for e in exams if e.verdict == "error"]
        for name, patch in patches.items():
            emit("fix", name=name)
            report = grade(work, patch, exams, emit)
            if report.verdict == "unclear" and errors and len(proven(exams)) < NEEDED:
                report.verdict, report.reason = "error", f"The model could not finish the tests. {errors[-1]}"[:400]
            reports[name] = report
        torn = [name for name, r in reports.items() if len(r.exams) == NEEDED and r.verdict == "unclear"]
        if torn:
            # Two tests disagree, so a third one decides. Its author is not told why it is needed.
            n = len(exams) + 1
            exams += write_exams(issue, work, llm, emit, limits, files, range(n, n + 1), 1, second)
            for name in torn if len(proven(exams)) > NEEDED else []:
                emit("fix", name=name)
                reports[name] = grade(work, patches[name], exams, emit)
    except (LLMError, RuntimeError) as exc:
        for name in patches.keys() - reports.keys():
            reports[name] = Report("error", str(exc)[:400])
    for name, report in reports.items():
        if report.verdict != "error":
            _beside(work, split(patches[name])[0], proven(exams), report, emit)
        emit("report", name=name, verdict=report.verdict, reason=report.reason)
    return {
        "exams": exams,
        "reports": reports,
        "seconds": round(time.monotonic() - started, 1),
        "steps": sum(e.steps for e in exams),
        "baseline_passed": len(work.baseline.passed),
        "usage": llm.usage(),
    }
