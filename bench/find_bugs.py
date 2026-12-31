"""Picks open bugs that suit the live site. Plain rules only: no model is asked.

GITHUB_TOKEN=... uv run python bench/find_bugs.py bugs.json
"""

import json
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx

PROJECTS = Path(__file__).with_name("projects.txt").read_text().split()
WRONG_KIND = re.compile(
    r"enhance|feature|question|doc|wontfix|won't|invalid|duplicate|discuss|typing|types|windows|perf|build|ci\b|security",
    re.IGNORECASE,
)
CODE = re.compile(r"```(?:py\w*|pycon)?[ \t]*\r?\n(.*?)```", re.DOTALL)
SAYS_WRONG = re.compile(
    r"\b(expected|actual|instead of|should (?:be|return|give|raise|not)|incorrect|wrong|traceback|raises?)\b",
    re.IGNORECASE,
)
DAYS = 900
MOST = 12
EACH = 2


def suits(issue: dict, now: datetime) -> str | None:
    """Why this issue was picked, or None when it does not suit."""
    body = issue.get("body") or ""
    labels = [x["name"] for x in issue["labels"]]
    if issue.get("pull_request") or issue["assignees"] or issue["locked"] or any(map(WRONG_KIND.search, labels)):
        return None
    if (
        re.match(
            r"\W*(feature|proposal|question|docs?|add|support|rfc|allow|performance|slow)\b",
            issue["title"],
            re.IGNORECASE,
        )
        or "?" in issue["title"]
    ):
        return None
    if now - datetime.fromisoformat(issue["created_at"]) > timedelta(days=DAYS) or issue["comments"] > 5:
        return None
    blocks = [b for b in CODE.findall(body) if re.search(r"\bimport\b|>>>", b) and len(b) < 2500]
    if not 150 < len(body) < 6000 or not blocks or not SAYS_WRONG.search(CODE.sub("", body) + issue["title"]):
        return None
    lines = min(len([x for x in b.splitlines() if x.strip()]) for b in blocks)
    bug = "labelled as a bug, and it" if any("bug" in x.lower() for x in labels) else "it"
    text = f"{bug} comes with {'an' if lines in (8, 11, 18) else 'a'} {lines}-line example that shows it going wrong"
    return text[0].upper() + text[1:] + "."


def taken(client: httpx.Client, repo: str, number: int) -> bool:
    """Whether a pull request, open or not, already mentions the issue."""
    res = client.get(f"/repos/{repo}/issues/{number}/timeline", params={"per_page": 100})
    res.raise_for_status()
    return any((e.get("source") or {}).get("issue", {}).get("pull_request") for e in res.json())


def look(client: httpx.Client, repo: str, now: datetime) -> list[dict]:
    """The newest open issues of a project that suit, two at the most so that no project is singled out."""
    found: list[dict] = []
    try:
        res = client.get(f"/repos/{repo}/issues", params={"state": "open", "per_page": 60})
        res.raise_for_status()
        for issue in res.json():
            why = suits(issue, now)
            if why and not taken(client, repo, issue["number"]):
                found.append({
                    "repo": repo, "number": issue["number"], "title": issue["title"][:140],
                    "url": issue["html_url"], "why": why, "created": issue["created_at"],
                })  # fmt: skip
            if len(found) == EACH:
                break
    except httpx.HTTPError as exc:
        print(f"{repo}: {exc}", file=sys.stderr)
    return found


def main(out: str) -> None:
    now = datetime.now(UTC)
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "goldseam"}
    if token := os.environ.get("GITHUB_TOKEN"):
        headers["Authorization"] = f"Bearer {token}"
    with (
        httpx.Client(base_url="https://api.github.com", headers=headers, timeout=20, follow_redirects=True) as client,
        ThreadPoolExecutor(4) as pool,
    ):
        found = [b for bugs in pool.map(lambda r: look(client, r, now), PROJECTS) for b in bugs]
    found.sort(key=lambda b: b["created"], reverse=True)
    if len(found) < 3:
        sys.exit(f"Only {len(found)} bugs were found, so the old list is kept.")
    Path(out).write_text(json.dumps({"made": now.isoformat(timespec="seconds"), "bugs": found[:MOST]}, indent=1))
    print(f"{len(found)} found, {min(MOST, len(found))} kept")


if __name__ == "__main__":
    main(sys.argv[1])
