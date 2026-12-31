"""Measures the neighbour comparison on fixes whose worth is already known. No model is used.

For every recorded fix, each changed call is also made against the maintainers' own fix. A change
they did not make is a side effect; one that they made too was wanted.

    uv run python bench/compare.py CASE OUT
"""

import json
import sys
import time
from pathlib import Path

from goldseam.neighbours import Neighbours, _say, differs, examples
from goldseam.sandbox import open_sandbox
from goldseam.workspace import Workspace

RUNS = ["gpt-oss-20b", "groq-v1", "groq-v2", "live"]


def recorded(name: str) -> tuple[dict, dict[str, dict]]:
    """The case, and every different fix on record for it."""
    path = Path(f"bench/cases/{name}.json")
    case = json.loads(path.read_text()) if path.exists() else {}
    fixes: dict[str, dict] = {}
    for folder in RUNS:
        path = Path(f"runs/{folder}/{name}.json")
        if not path.exists():
            continue
        run = json.loads(path.read_text())
        case = case or run["issue"]
        for a in run["outcome"]["attempts"]:
            if a["patch"] and a["patch"] not in [f["patch"] for f in fixes.values()]:
                right = a["judge"]["solved"] if a.get("judge") else False
                fixes[f"{folder}/{a['n']}"] = {
                    "patch": a["patch"], "test": a["test"], "right": right, "claimed": a["verdict"] == "verified",
                }  # fmt: skip
    if case.get("maintainer_diff"):
        fixes["maintainers"] = {"patch": case["maintainer_diff"], "test": "", "right": True, "claimed": True}
    return case, fixes


def main(name: str, out: str) -> None:
    case, fixes = recorded(name)
    tests = [f["test"] for f in fixes.values() if f["test"]]
    box = open_sandbox("docker", 7200)
    results = {}
    try:
        work = Workspace(box, case["repo"], case["base"])
        work.checkout()
        work.install()
        box.cut_network()
        work.measure_baseline()
        for key, fix in fixes.items():
            began = time.monotonic()
            near = Neighbours(work, fix["patch"], [fix["test"]] if fix["test"] else tests[:2])
            row = {"right": fix["right"], "claimed": fix["claimed"], "log": near.log, "calls": len(near.before)}
            try:
                found = near.compare(fix["patch"])
            except RuntimeError as exc:
                results[key] = row | {"note": str(exc)}
                continue
            row["seconds"] = round(time.monotonic() - began, 1)
            row |= {"tried": found.tried, "note": found.note, "changed": len(found.changes), "side": None}
            theirs: list = []
            if case.get("maintainer_diff"):
                work.apply(case["maintainer_diff"])
                theirs = near.observe()
                work.reset()
            truth = {t[0]: t for t in theirs}
            was = {b[0]: b for b in near.before}
            listed, shown = [], examples(found.changes)
            for c in found.changes:
                t = truth.get(c.call)
                listed.append(
                    {"call": c.call[:600], "before": c.before[:600], "after": c.after[:600], "shown": c in shown}
                    | (
                        {"theirs": _say(t)[:600], "wanted": differs(was[c.call], t), "same": _say(t) == c.after}
                        if t
                        else {}
                    )
                )
            if theirs:
                row["side"] = sum(not x["wanted"] for x in listed if "wanted" in x)
                row["other"] = sum(x["wanted"] and not x["same"] for x in listed if "wanted" in x)
            results[key] = row | {
                "changes": [x for x in listed if x["shown"]] + [x for x in listed if not x["shown"]][:100]
            }
            print(
                name,
                key,
                {
                    k: row.get(k)
                    for k in ("right", "claimed", "calls", "seconds", "tried", "changed", "side", "other", "note")
                },
            )
    finally:
        box.close()
    path = Path(out) / f"{name}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(results, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main(*sys.argv[1:3])
