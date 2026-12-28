"""Turns a finished check into a short page for a GitHub job summary."""

from __future__ import annotations

import re

TITLE = {
    "holds": "The fix holds",
    "fails": "The fix does not hold",
    "unclear": "Goldseam can't tell",
    "error": "The fix could not be checked",
}


def page(run: dict, name: str = "fix") -> str:
    report, issue = run["reports"][name], run["issue"]
    parts = [f"## {TITLE[report['verdict']]}", _plain(report["reason"])]
    parts.append(f"Issue: [{issue['repo']} #{issue['number']}]({issue['url']})")
    if report["exams"]:
        rows = [f"| {i} | Fails | {'Passes' if e['ok'] else 'Fails'} |" for i, e in enumerate(report["exams"], 1)]
        parts.append("\n".join(["| Test of the bug | Before the fix | With the fix |", "|---|---|---|", *rows]))
    rows = [f"| {_plain(n)} | {'Passes' if ok else 'Fails'} |" for e in report["exams"] for n, ok in e["cases"].items()]
    if any(e["gained"] and not e["ok"] for e in report["exams"]):
        parts.append("\n".join(["| Each part tested | With the fix |", "|---|---|", *rows]))
    if report["broke"]:
        parts.append(f"**Worked before, fails now**\n\n{_names(report['broke'])}")
        parts.append(_fold("What the failures say", report["detail"]))
    if report["review"]:
        parts.append(
            "**Needs a person.** These older tests fail with the fix's source code, "
            f"but the fix also rewrites them, so they were not counted.\n\n{_names(report['review'])}"
        )
    parts += [_plain(note) for note in report["notes"]]
    for i, exam in enumerate(report["exams"], 1):
        parts.append(_fold(f"Test {i}, written without seeing the fix", exam["code"], "python"))
        if exam["after"]:
            parts.append(_fold(f"Why test {i} still fails", exam["after"]))
    parts.append(
        f"Checked in {run['seconds'] / 60:.1f} minutes with {_plain(run['model'])}. The model only wrote the tests; "
        "ordinary code ran them and decided. This is evidence, not a guarantee."
    )
    return "\n\n".join(parts) + "\n"


def skipped(why: str) -> str:
    return f"## Goldseam did not check this\n\n{_plain(why)}\n"


def _plain(text: str) -> str:
    """Messages can quote a stranger's code, so nothing in them may act as markup."""
    return re.sub(r"([\\`*_\[\]<>|#])", r"\\\1", " ".join(str(text).split()))


def _names(names: list[str]) -> str:
    shown = "\n".join(f"- {_plain(n)}" for n in names[:15])
    return shown + (f"\n- and {len(names) - 15} more" if len(names) > 15 else "")


def _fold(title: str, text: str, language: str = "text") -> str:
    fence = "`" * max(3, 1 + max((len(run) for run in re.findall(r"`+", text)), default=0))
    return f"<details><summary>{title}</summary>\n\n{fence}{language}\n{text.rstrip()}\n{fence}\n\n</details>"
