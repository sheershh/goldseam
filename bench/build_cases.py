"""Turns the frozen issue list into benchmark cases, then checks each one without a model.

A case is usable only if the maintainers' tests fail before their fix and pass after it.
Usage: uv run python bench/build_cases.py candidates.json
"""

import concurrent.futures as cf
import json
import sys
from pathlib import Path

from goldseam import env
from goldseam.github import fetch_file
from goldseam.sandbox import REPO, VercelSandbox, write_file
from goldseam.workspace import Workspace

# Chosen on 2026-12-24 before the agent had been run on any of them.
# marshmallow #3137 was on the list and was removed: its base commit already contains the fix.
FROZEN = [
    ("pallets/werkzeug", 3356), ("more-itertools/more-itertools", 1374),
    ("more-itertools/more-itertools", 1358), ("more-itertools/more-itertools", 1308), ("python-poetry/tomlkit", 743),
    ("python-poetry/tomlkit", 727), ("r1chardj0n3s/parse", 274), ("prettytable/prettytable", 474),
    ("facelessuser/soupsieve", 338), ("facelessuser/soupsieve", 314), ("dateutil/dateutil", 1157),
    ("tkem/cachetools", 440), ("jaraco/inflect", 242), ("python-humanize/humanize", 333), ("theskumar/python-dotenv", 699),
]  # fmt: skip
OUT = Path(__file__).parent / "cases"


def build(c: dict) -> str:
    base, name = c["parents"][0], f"{c['repo'].split('/')[1]}-{c['issue']}"
    tests = {p: fetch_file(c["repo"], p, c["fix"]) for p in c["tests"]}
    fixed = fetch_file(c["repo"], c["src"], c["fix"])
    box = VercelSandbox(900)
    try:
        w = Workspace(box, c["repo"], base)
        w.checkout()
        w.install()
        box.cut_network()
        baseline = w.measure_baseline()
        for p, text in tests.items():
            write_file(box, f"{REPO}/{p}", text)
        targets = " ".join(tests)
        before = w.run_suite(targets)
        write_file(box, f"{REPO}/{c['src']}", fixed)
        after = w.run_suite(targets)
        diff = box.sh(f"cd {REPO} && git diff -- {c['src']}").out
    finally:
        box.close()
    must_pass = sorted(after.passed - before.passed)
    if not must_pass:
        return f"DROP {name}: base {len(baseline.passed)}/{len(baseline.failed)} before {len(before.passed)}/{len(before.failed)} after {len(after.passed)}/{len(after.failed)} {after.out[-300:]!r}"
    case = {
        "id": name, "repo": c["repo"], "issue": c["issue"], "url": f"https://github.com/{c['repo']}/issues/{c['issue']}",
        "title": c["title"], "body": c["body"], "base": base, "fix_commit": c["fix"], "fix_pr": c["pr"],
        "merged": c["merged"], "fixed_file": c["src"], "hidden_tests": tests, "must_pass": must_pass,
        "keep_passing": sorted(after.passed & before.passed), "maintainer_diff": diff,
    }  # fmt: skip
    OUT.mkdir(exist_ok=True)
    (OUT / f"{name}.json").write_text(json.dumps(case, indent=1, ensure_ascii=False))
    return f"OK   {name}: baseline {len(baseline.passed)} pass {len(baseline.failed)} fail, {len(must_pass)} must pass"


def safe(c: dict) -> str:
    try:
        return build(c)
    except Exception as exc:  # noqa: BLE001 - one bad case must not stop the rest
        return f"ERR  {c['repo']} {c['issue']}: {str(exc)[:400]}"


if __name__ == "__main__":
    env.load()
    found = {(c["repo"], c["issue"]): c for c in json.loads(Path(sys.argv[1]).read_text())}
    todo = [found[k] for k in FROZEN if not (OUT / f"{k[0].split('/')[1]}-{k[1]}.json").exists()]
    with cf.ThreadPoolExecutor(5) as pool:
        for line in pool.map(safe, todo):
            print(line, flush=True)
