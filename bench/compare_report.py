"""Scores the neighbour comparison: does it separate pairs of right fixes from pairs with a wrong one?

Only pairs in which both fixes passed their own checks count, since those are the ones a visitor would see.

    uv run python bench/compare_report.py runs/compare-v1
"""

import json
import sys
from pathlib import Path


def pairs(folder: Path) -> dict[tuple[bool, str], list[str]]:
    found: dict[tuple[bool, str], list[str]] = {}
    for path in sorted(folder.glob("*.json")):
        for run, row in json.loads(path.read_text()).items():
            for key, pair in row.items():
                if not key.startswith("pair"):
                    continue
                two = [row[f"fix {n}"] for n in key.split()[1:]]
                if any(f["verdict"] != "verified" for f in two):
                    continue
                split = pair["only first"] + pair["only second"] + pair["differ"] + pair["both answer"]
                said = "nothing to compare" if not row["calls"] else "differ" if split else "alike"
                found.setdefault((all(f["right"] for f in two), said), []).append(f"{path.stem} ({run})")
    return found


if __name__ == "__main__":
    for (right, said), names in sorted(pairs(Path(sys.argv[1])).items(), reverse=True):
        print(f"{'both right' if right else 'one or both wrong':18} {said:19} {len(names)}: {', '.join(names)}")
