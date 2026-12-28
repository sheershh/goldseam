"""Command line: `goldseam fix <issue url>` and `goldseam bench`."""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from . import env, summary
from .agent import Limits
from .github import GitHubError, Issue, fetch_issue, fetch_pull
from .llm import LLM, PROVIDERS, LLMError
from .runner import hidden_test_judge, inspect, known_fixes, repair, save

EXIT = {"holds": 0, "fails": 1, "error": 2, "unclear": 3}
SAYS = {"holds": "HOLDS", "fails": "DOES NOT HOLD", "unclear": "CAN'T TELL", "error": "COULD NOT CHECK"}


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
        case "review":
            print(f"{t}  review: {'test corrected' if event['changed'] else 'test kept as it was'}")
        case "exam":
            print(f"{t}  the fix {'passes' if event['ok'] else 'fails'} the test from attempt {event['test']}")
        case "suite":
            print(f"{t}  {event['kept']} earlier tests still pass, {len(event['broke'])} broke")
        case "report":
            print(f"{t}  {SAYS[event['verdict']]}: {event['reason']}")
        case "verdict":
            print(f"{t}  {event['verdict'].upper()}: {event['reason']}\n{event['summary']}")
    sys.stdout.flush()


def case_issue(case: dict) -> Issue:
    return Issue(case["repo"], case["issue"], case["title"], case["body"], case["url"], case["base"], "closed")


def _second(a: argparse.Namespace) -> LLM | None:
    """A second model for every other attempt, unless one model was asked for by name."""
    other = PROVIDERS[a.provider].second_model
    return LLM(a.provider, other) if other and not a.model else None


def _add(path: Path, text: str) -> None:
    with path.open("a") as file:
        file.write(text)


def _to_check(a: argparse.Namespace) -> tuple[Issue, str]:
    if not a.pr:
        if not a.url:
            raise GitHubError("Give the link of the issue that the patch is for.")
        try:
            return fetch_issue(a.url, a.base), a.patch.read_text()
        except OSError as exc:
            raise GitHubError(f"The patch could not be read: {exc}") from exc
    pull = fetch_pull(a.pr)
    if not a.url and not pull.issue:
        raise GitHubError('The pull request does not name an issue, for example "Fixes #12". Give the issue link too.')
    issue = fetch_issue(a.url or f"https://github.com/{pull.repo}/issues/{pull.issue}", a.base or pull.base)
    if issue.repo.lower() != pull.repo.lower():
        raise GitHubError("The issue and the pull request are in different repositories.")
    return issue, pull.patch


def main(argv: list[str] | None = None) -> int:
    env.load()
    parser = argparse.ArgumentParser(prog="goldseam", description="Reads a GitHub issue and proves a fix for it.")
    parser.add_argument("--provider", default="local", choices=sorted(PROVIDERS))
    parser.add_argument("--model")
    parser.add_argument("--sandbox", default="vercel", choices=["vercel", "docker"])
    parser.add_argument("--steps", type=int, help="Most steps in one attempt")
    parser.add_argument("--minutes", type=float, default=20, help="Time limit for each attempt")
    parser.add_argument("--attempts", type=int, default=3, help="Most attempts to make; 1 turns cross-checking off")
    sub = parser.add_subparsers(dest="cmd", required=True)
    fix = sub.add_parser("fix", help="Work on one issue")
    fix.add_argument("url")
    fix.add_argument("--base", help="Commit to start from, default is the latest")
    fix.add_argument("--out", type=Path)
    check = sub.add_parser("check", help="Check a fix that somebody else wrote (experimental)")
    check.add_argument("url", nargs="?", help="Issue link; with --pr it is read from the pull request")
    given = check.add_mutually_exclusive_group(required=True)
    given.add_argument("--pr", help="Pull request link")
    given.add_argument("--patch", type=Path, help="File holding a git diff")
    check.add_argument("--base", help="Commit the patch was made from, default is the latest")
    check.add_argument("--out", type=Path)
    check.add_argument("--summary", type=Path, help="Add a readable report to this Markdown file")
    bench = sub.add_parser("bench", help="Run benchmark cases and score them with the hidden tests")
    bench.add_argument("case", nargs="+", help="Case ids, or 'all'")
    bench.add_argument("--out", type=Path, default=Path("runs"))
    bench.add_argument("--check", type=Path, metavar="RUNS", help="Check the recorded fixes in this folder instead")
    serve = sub.add_parser("serve", help="Stream live runs to the website on this machine")
    serve.add_argument("--port", type=int, default=8000)
    a = parser.parse_args(argv)
    spec = PROVIDERS[a.provider]
    limits = Limits(
        steps=a.steps or spec.steps,
        seconds=int(a.minutes * 60),
        context_tokens=spec.context_tokens,
        reply_tokens=spec.reply_tokens,
        failed_checks=spec.failed_checks,
    )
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
                fetch_issue(a.url, a.base),
                LLM(a.provider, a.model),
                a.sandbox,
                limits,
                show,
                tries=a.attempts,
                second=_second(a),
            )
            print(run["outcome"]["patch"] or "No patch.")
            if a.out:
                save(run, a.out)
            return 0 if run["outcome"]["verdict"] == "verified" else 1
        if a.cmd == "check":
            issue, patch = _to_check(a)
            run = inspect(issue, {"fix": patch}, LLM(a.provider, a.model), a.sandbox, limits, show, a.attempts)
            if a.out:
                save(run, a.out)
            if a.summary:
                _add(a.summary, summary.page(run))
            return EXIT[run["reports"]["fix"]["verdict"]]
        folder = Path("bench/cases")
        ids = sorted(p.stem for p in folder.glob("*.json")) if a.case == ["all"] else a.case
        for name in ids:
            case = json.loads((folder / f"{name}.json").read_text())
            print(f"\n#### {name}: {case['title']}")
            if a.check:
                recorded = json.loads((a.check / f"{name}.json").read_text())
                patches, truth = known_fixes(case, recorded)
                run = inspect(case_issue(case), patches, LLM(a.provider, a.model), a.sandbox, limits, show, a.attempts)
                save(run | {"case": name, "truth": truth}, a.out / f"{name}.json")
                continue
            run = repair(
                case_issue(case), LLM(a.provider, a.model), a.sandbox, limits, show, hidden_test_judge(case), a.attempts,
                _second(a),
            )  # fmt: skip
            cut = [x["reason"] for x in run["outcome"]["attempts"] if "limit is used up" in x["reason"]]
            if cut:
                raise LLMError(f"{name} was not scored, because the run was cut short. {cut[0]}")
            run["case"] = name
            save(run, a.out / f"{name}.json")
            print(f"hidden tests: {run['judge']}")
        return 0
    except (GitHubError, LLMError) as exc:
        if getattr(a, "summary", None):
            _add(a.summary, summary.skipped(str(exc)))
        print(f"error: {exc}", file=sys.stderr)
        return 2
