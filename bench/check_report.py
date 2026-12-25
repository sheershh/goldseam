"""Scores recorded checks: python bench/check_report.py runs/check-gpt-oss-20b

A fix counts as right when it is the maintainers' own or passed their hidden tests. The rules
were fixed before the full run: "can't tell" and errors are never counted as correct answers.
"""

from __future__ import annotations

import json
import statistics
import sys
from collections import Counter
from pathlib import Path


def main(folder: str) -> None:
    runs = [json.loads(p.read_text()) for p in sorted(Path(folder).glob("*.json"))]
    groups: dict[str, Counter] = {k: Counter() for k in ("maintainers", "right", "wrong, claimed", "wrong, unfinished")}
    for run in runs:
        row = []
        for name, report in run["reports"].items():
            fact = run["truth"][name]
            kind = "right" if fact["right"] else "wrong, claimed" if fact["claimed"] else "wrong, unfinished"
            groups["maintainers" if name == "maintainers" else kind][report["verdict"]] += 1
            row.append(f"{name} ({'right' if fact['right'] else 'wrong'}): {report['verdict']}")
        print(f"{run['case']:22} {run['seconds'] / 60:5.1f} min  {'; '.join(row)}")
    print()
    for kind, count in groups.items():
        print(f"{kind:18} {sum(count.values()):3}  {dict(count)}")
    print(f"median {statistics.median(r['seconds'] for r in runs) / 60:.1f} minutes for {len(runs)} issues")


if __name__ == "__main__":
    main(sys.argv[1])
