"""Command line: `goldseam fix <issue url>` and `goldseam bench`."""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from . import env
from .agent import Limits
from .github import GitHubError, Issue, fetch_issue
from .llm import LLM, PROVIDERS, LLMError
from .runner import hidden_test_judge, repair, save


def show(event: dict) -> None:
    kind, t = event["kind"], f"{event['t']:>7.1f}s"
    match kind:
        case "stage":
            print(f"{t}  == {event['stage']}")
        case "baseline":
            print(f"{t}  {event['passed']} tests pass before any change, {event['failed']} fail")
        case "tool":
            args = " ".join(str(v).replace("\n", "⏎")[:90] for v in event["args"].values())
            print(f"{t}  {event['tool']} {args}")
        case "result" if not event["ok"]:
            print(f"{t}    ! {event['text'][:160]}")
        case "gate":
            print(f"{t}  [{'PASS' if event['ok'] else 'FAIL'}] {event['gate']}: {event['reason'][:200]}")
        case "attempt":
            print(f"{t}  ---- attempt {event['n']}")
        case "cross":
            print(
                f"{t}  fix {event['patch']} {'passes' if event['ok'] else 'fails'} the test from attempt {event['test']}"
            )
        case "verdict":
            print(f"{t}  {event['verdict'].upper()}: {event['reason']}\n{event['summary']}")
    sys.stdout.flush()


def case_issue(case: dict) -> Issue:
    return Issue(case["repo"], case["issue"], case["title"], case["body"], case["url"], case["base"], "closed")


def main(argv: list[str] | None = None) -> int:
    env.load()
    parser = argparse.ArgumentParser(prog="goldseam", description="Reads a GitHub issue and proves a fix for it.")
    parser.add_argument("--provider", default="local", choices=sorted(PROVIDERS))
    parser.add_argument("--model")
    parser.add_argument("--sandbox", default="vercel", choices=["vercel", "docker"])
    parser.add_argument("--steps", type=int, default=32)
    parser.add_argument("--minutes", type=float, default=20, help="Time limit for each attempt")
    parser.add_argument("--attempts", type=int, default=3, help="Most attempts to make; 1 turns cross-checking off")
    sub = parser.add_subparsers(dest="cmd", required=True)
    fix = sub.add_parser("fix", help="Work on one issue")
    fix.add_argument("url")
    fix.add_argument("--base", help="Commit to start from, default is the latest")
    fix.add_argument("--out", type=Path)
    bench = sub.add_parser("bench", help="Run benchmark cases and score them with the hidden tests")
    bench.add_argument("case", nargs="+", help="Case ids, or 'all'")
    bench.add_argument("--out", type=Path, default=Path("runs"))
    serve = sub.add_parser("serve", help="Stream live runs to the website on this machine")
    serve.add_argument("--port", type=int, default=8000)
    a = parser.parse_args(argv)
    limits = Limits(steps=a.steps, seconds=int(a.minutes * 60))
    if a.cmd == "serve":
        import uvicorn

        os.environ.update(GOLDSEAM_PROVIDER=a.provider, GOLDSEAM_SANDBOX=a.sandbox)
        if a.model:
            os.environ["GOLDSEAM_MODEL"] = a.model
        uvicorn.run("goldseam.server:app", host="127.0.0.1", port=a.port)
        return 0
    try:
        if a.cmd == "fix":
            run = repair(
                fetch_issue(a.url, a.base), LLM(a.provider, a.model), a.sandbox, limits, show, tries=a.attempts
            )
            print(run["outcome"]["patch"] or "No patch.")
            if a.out:
                save(run, a.out)
            return 0 if run["outcome"]["verdict"] == "verified" else 1
        folder = Path("bench/cases")
        ids = sorted(p.stem for p in folder.glob("*.json")) if a.case == ["all"] else a.case
        for name in ids:
            case = json.loads((folder / f"{name}.json").read_text())
            print(f"\n#### {name}: {case['title']}")
            run = repair(
                case_issue(case), LLM(a.provider, a.model), a.sandbox, limits, show, hidden_test_judge(case), a.attempts
            )
            run["case"] = name
            save(run, a.out / f"{name}.json")
            print(f"hidden tests: {run['judge']}")
        return 0
    except (GitHubError, LLMError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
