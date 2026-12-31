"""Measures the neighbour comparison on fixes whose worth is already known. No model is used.

Every pair of recorded fixes that passed each other's checks is compared, and so is each fix with
the maintainers' own. A call that worked before and that the maintainers left alone is a side effect.

    uv run python bench/compare.py CASE OUT
"""

import json
import sys
import time
from itertools import combinations
from pathlib import Path

from goldseam.neighbours import Neighbours, differs, disagreements, say
from goldseam.sandbox import open_sandbox
from goldseam.workspace import Workspace

RUNS = ["gpt-oss-20b", "groq-v1", "groq-v2", "live"]


def recorded(name: str) -> tuple[dict, dict[str, list[dict]]]:
    """The case, and the fixes that each recorded run made for it."""
    path = Path(f"bench/cases/{name}.json")
    case, found = json.loads(path.read_text()) if path.exists() else {}, {}
    for folder in RUNS:
        path = Path(f"runs/{folder}/{name}.json")
        if path.exists():
            run = json.loads(path.read_text())
            case = case or run["issue"]
            found[folder] = [a for a in run["outcome"]["attempts"] if a["patch"]]
    return case, {folder: fixes for folder, fixes in found.items() if fixes}


def example(rows: dict, i: int) -> dict:
    return {who: (seen[i][0] if who == "call" else say(seen[i]))[:500] for who, seen in rows.items()}


def measure(work: Workspace, fixes: list[dict], theirs: str) -> dict:
    began = time.monotonic()
    near = Neighbours(work, [f["patch"] for f in fixes], [f["test"] for f in fixes if f["test"]])
    before, seen = near.watch([f["patch"] for f in fixes] + [theirs] * bool(theirs))
    out: dict = {"seconds": round(time.monotonic() - began, 1), "log": near.log[-90:], "calls": len(before)}
    out["worked"] = sum(b[1] == "value" for b in before)
    truth = seen[len(fixes)] if theirs else None
    for f, after in zip(fixes, seen, strict=False):
        changed = [i for i, b in enumerate(before) if b[1] == "value" and differs(b, after[i])]
        one = {"right": (f.get("judge") or {}).get("solved", False), "verdict": f["verdict"], "changed": len(changed)}
        if truth:
            one["side"] = sum(not differs(before[i], truth[i]) for i in changed)
            one["other"] = sum(differs(after[i], truth[i]) for i in changed) - one["side"]
        out[f"fix {f['n']}"] = one
    for (x, a), (y, b) in combinations(zip([f["n"] for f in fixes], seen, strict=False), 2):
        split = disagreements(before, a, b)
        rows = {"call": before, "before": before, f"fix {x}": a, f"fix {y}": b} | ({"theirs": truth} if truth else {})
        failed = [i for i, p in enumerate(before) if p[1] != "value" and differs(a[i], b[i])]
        out[f"pair {x} {y}"] = {
            "only first": len(split["one"]), "only second": len(split["two"]), "differ": len(split["both"]),
            "was failing": len(failed), "both answer": sum(a[i][1] == b[i][1] == "value" for i in failed),
            "failing examples": [example(rows, i) for i in sorted(failed, key=lambda i: len(before[i][0]))[:6]],
            "examples": [example(rows, i) for part in split.values() for i in sorted(part, key=lambda i: len(before[i][0]))[:4]],
        }  # fmt: skip
    return out


def main(name: str, out: str) -> None:
    case, runs = recorded(name)
    box, results = open_sandbox("docker", 3000), {}
    try:
        work = Workspace(box, case["repo"], case["base"])
        work.checkout()
        work.install()
        box.cut_network()
        work.measure_baseline()
        for folder, fixes in runs.items():
            results[folder] = measure(work, fixes, case.get("maintainer_diff", ""))
            print(name, folder, json.dumps(results[folder])[:3000], flush=True)
    finally:
        box.close()
    path = Path(out) / f"{name}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(results, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main(*sys.argv[1:3])
