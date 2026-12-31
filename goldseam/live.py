"""One run for the public website.

It is started in a sandbox that holds the keys and never runs the repository's code. That happens
in a second sandbox, which has neither keys nor a network. Events go to the website as they happen.
"""

from __future__ import annotations

import json
import os
import signal
import sys
import threading
import time
from collections.abc import Callable

import httpx

from .agent import Limits
from .github import Issue
from .llm import LLM, PROVIDERS
from .runner import inspect, repair

ATTEMPT_SECONDS = 720  # three attempts and the preparation have to fit in the sandbox's 45 minutes
FLUSH_SECONDS = 1.5
MOST_IN_ONE_POST = 40


class Reporter:
    """Sends events in order from a thread, so a slow website never holds up the agent."""

    def __init__(self, url: str, token: str, client: httpx.Client | None = None, pause: float = FLUSH_SECONDS) -> None:
        self._url, self._pause = url, pause
        self._client = client or httpx.Client(timeout=30)
        self._headers = {"Authorization": f"Bearer {token}"}
        self._events: list[dict] = []
        self._sent = 0
        self._closing = threading.Event()
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def add(self, event: dict) -> None:
        self._events.append(event)

    def finish(self, end: dict) -> None:
        """`end` holds either the finished run or a problem."""
        self._closing.set()
        self._thread.join(60)
        for wait in (0, 2, 5, 10, 20):
            time.sleep(wait * bool(self._pause))
            if self._flush() and self._post({"end": end}):
                return
        raise RuntimeError("The website did not accept the result.")

    def _loop(self) -> None:
        while not self._closing.wait(self._pause):
            self._flush()

    def _flush(self) -> bool:
        while self._sent < len(self._events):
            batch = self._events[self._sent : self._sent + MOST_IN_ONE_POST]
            if not self._post({"from": self._sent, "events": batch}):
                return False
            self._sent += len(batch)
        return True

    def _post(self, body: dict) -> bool:
        try:
            res = self._client.post(self._url, json=body, headers=self._headers)
        except httpx.HTTPError as exc:
            print(f"post failed: {type(exc).__name__}", file=sys.stderr)
            return False
        if res.status_code != 200:
            print(f"post refused: HTTP {res.status_code}", file=sys.stderr)
        return res.status_code == 200


def limits_for(provider: str) -> Limits:
    spec = PROVIDERS[provider]
    return Limits(
        steps=spec.steps,
        seconds=ATTEMPT_SECONDS,
        context_tokens=spec.context_tokens,
        reply_tokens=spec.reply_tokens,
        failed_checks=spec.failed_checks,
    )


def ending(run: dict) -> dict:
    """A run that an error or a used-up limit cut short is a problem, not a result about the bug."""
    out = run["outcome"]
    reasons = [out["reason"], *(a["reason"] for a in out["attempts"])]
    if out["verdict"] != "verified" and any("limit is used up" in r for r in reasons):
        return {"problem": "limit"}
    if out["verdict"] == "error":
        return {"problem": "error", "detail": out["reason"][:300]}
    return {"run": {k: run[k] for k in ("model", "usage", "outcome")}}


def ending_check(run: dict) -> dict:
    """The same for a check of somebody else's fix."""
    report = run["reports"]["fix"]
    if report["verdict"] in ("error", "unclear") and any("limit is used up" in e["reason"] for e in run["exams"]):
        return {"problem": "limit"}
    if report["verdict"] == "error":
        return {"problem": "error", "detail": report["reason"][:300]}
    return {"run": {"model": run["model"], "check": report | {"baseline_passed": run["baseline_passed"]}}}


def examine(issue: Issue, patch: str, report: Reporter, provider: str = "groq", look: Callable = inspect) -> None:
    _guard(report, lambda llm, second: ending_check(
        look(issue, {"fix": patch}, llm, "vercel", limits_for(provider), report.add, second=second)
    ), provider)  # fmt: skip


def work(issue: Issue, report: Reporter, provider: str = "groq", mend: Callable[..., dict] = repair) -> None:
    _guard(report, lambda llm, second: ending(
        mend(issue, llm, "vercel", limits_for(provider), report.add, second=second)
    ), provider)  # fmt: skip


def _guard(report: Reporter, job: Callable[[LLM, LLM | None], dict], provider: str) -> None:
    try:
        other = PROVIDERS[provider].second_model
        end = job(LLM(provider), LLM(provider, other) if other else None)
    except Exception as exc:  # noqa: BLE001 - whatever happened, the visitor is told and the run is closed
        print(f"{type(exc).__name__}: {exc}", file=sys.stderr)
        end = {"problem": "error"}
    report.finish(end)


def _out_of_time(*_: object) -> None:
    raise RuntimeError("The run reached its 40 minute limit.")


def main() -> None:
    signal.signal(signal.SIGTERM, _out_of_time)
    report = Reporter(os.environ["RUN_URL"], os.environ["RUN_TOKEN"])
    issue = Issue(**json.loads(os.environ["RUN_ISSUE"]))
    if patch := os.environ.get("RUN_PATCH"):
        examine(issue, patch, report)
    else:
        work(issue, report)


if __name__ == "__main__":
    main()
