"""Writes the benchmark table in the README from the recorded runs, so it cannot drift from them."""

import json
from pathlib import Path

root = Path(__file__).parent.parent
SAID = {"verified": "Fixed", "unconfirmed": "Not confirmed", "reproduced": "Bug proven, no fix", "unproven": "Bug not reproduced", "error": "Error"}  # fmt: skip
cases = {p.stem: json.loads(p.read_text()) for p in sorted((root / "bench/cases").glob("*.json"))}
runs = {p.stem: json.loads(p.read_text()) for p in sorted((root / "runs/gpt-oss-20b").glob("*.json"))}


def passed(judge: dict | None) -> bool:
    return bool(judge and judge["solved"])


claimed = [r for r in runs.values() if r["outcome"]["verdict"] == "verified"]
right = [r for r in claimed if passed(r["judge"])]
first = [r["outcome"]["attempts"][0] for r in runs.values() if r["outcome"]["attempts"]]
alone = [a for a in first if a["verdict"] == "verified"]
alone_right = [a for a in alone if passed(a["judge"])]
lines = [
    (
        f"**{len(right)} of {len(runs)} bugs fixed**, counting only fixes that Goldseam claimed and that also pass the "
        f"maintainers' hidden tests. It claimed {len(claimed)} fixes, so {len(claimed) - len(right)} of its claims were wrong."
    ),
    "",
    f"With a single attempt and no cross-checking, the same runs give {len(alone_right)} fixed out of {len(alone)} claimed.",
    "",
]
if left := len(cases) - len(runs):
    lines += [f"{left} of the {len(cases)} cases are still running and are not in these numbers.", ""]
lines += ["| Issue | Goldseam says | Hidden tests | Attempts | Minutes |", "|---|---|---|---|---|"]
for name, r in runs.items():
    c, o = cases[name], r["outcome"]
    label = f"{c['repo'].split('/')[1]} #{c['issue']}"
    mark = "–" if not o["patch"] else "Pass" if passed(r["judge"]) else "Fail"
    lines.append(
        f"| [{label}]({c['url']}) | {SAID[o['verdict']]} | {mark} | {len(o['attempts'])} | {o['seconds'] / 60:.0f} |"
    )
readme = root / "README.md"
head, rest = readme.read_text().split("<!-- results -->\n")
tail = rest.split("<!-- /results -->")[1]
readme.write_text(head + "<!-- results -->\n" + "\n".join(lines) + "\n<!-- /results -->" + tail)
print("\n".join(lines))
