"""Runs the agent on one issue and records everything it did."""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path

from .agent import Limits
from .github import Issue
from .jury import solve
from .llm import LLM
from .sandbox import REPO, Sandbox, lifetime, open_sandbox, write_file
from .workspace import Workspace


def repair(
    issue: Issue,
    llm: LLM,
    sandbox: str = "vercel",
    limits: Limits | None = None,
    on_event: Callable[[dict], None] = lambda _: None,
    judge: Callable[[Sandbox, Workspace], dict] | None = None,
    tries: int = 3,
) -> dict:
    events: list[dict] = []

    def emit(event: dict) -> None:
        events.append(event)
        on_event(event)

    emit({"t": 0, "kind": "issue", **issue.as_dict()})
    box = open_sandbox(sandbox, lifetime((limits or Limits()).seconds, tries))
    try:
        work = Workspace(box, issue.repo, issue.base)
        outcome = solve(issue, work, llm, emit, limits, tries)
        judged = None
        if judge and outcome.attempts:
            # Every attempt is marked, which shows what one attempt alone would have scored.
            for a in outcome.attempts:
                work.reset()
                if a.patch:
                    work.apply(a.patch)
                a.judge = judge(box, work)
            judged = next(a.judge for a in outcome.attempts if a.n == outcome.winner)
    finally:
        box.close()
    return {
        "issue": issue.as_dict(),
        "model": llm.model,
        "provider": llm.provider,
        "finished": datetime.now(UTC).isoformat(timespec="seconds"),
        "outcome": asdict(outcome),
        "judge": judged,
        "events": events,
    }


def hidden_test_judge(case: dict) -> Callable[[Sandbox, Workspace], dict]:
    """Scores a patch with the maintainers' own tests, which the agent never sees.

    The tests are written into the sandbox only after the agent has finished.
    """

    def judge(box: Sandbox, work: Workspace) -> dict:
        if not work.diff():
            return {"solved": False, "passed": 0, "needed": len(case["must_pass"]), "broke": 0}
        for path, text in case["hidden_tests"].items():
            write_file(box, f"{REPO}/{path}", text)
        run = work.run_suite(" ".join(case["hidden_tests"]))
        got = run.passed & set(case["must_pass"])
        broke = set(case["keep_passing"]) - run.passed
        return {
            "solved": len(got) == len(case["must_pass"]) and not broke,
            "passed": len(got),
            "needed": len(case["must_pass"]),
            "broke": len(broke),
        }

    return judge


def save(run: dict, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(run, ensure_ascii=False, indent=1))
