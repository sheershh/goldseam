"""Read-only access to public GitHub data. Goldseam never writes to GitHub."""

from __future__ import annotations

import os
import re
from dataclasses import asdict, dataclass

import httpx

ISSUE_URL = re.compile(r"^(?:https?://)?(?:www\.)?github\.com/([\w.-]+)/([\w.-]+)/issues/(\d+)(?:[/?#].*)?$")


class GitHubError(RuntimeError):
    pass


@dataclass(frozen=True)
class Issue:
    repo: str
    number: int
    title: str
    body: str
    url: str
    base: str
    state: str = "open"

    def as_dict(self) -> dict:
        return asdict(self)


def parse_issue_url(url: str) -> tuple[str, int]:
    match = ISSUE_URL.match(url.strip())
    if not match:
        raise GitHubError("That is not a GitHub issue link. It should look like github.com/owner/repo/issues/123")
    return f"{match[1]}/{match[2]}", int(match[3])


def _get(path: str, accept: str = "application/vnd.github+json") -> httpx.Response:
    headers = {"Accept": accept, "User-Agent": "goldseam"}
    if token := os.environ.get("GITHUB_TOKEN"):
        headers["Authorization"] = f"Bearer {token}"
    try:
        res = httpx.get(f"https://api.github.com{path}", headers=headers, timeout=30, follow_redirects=True)
    except httpx.HTTPError as exc:
        raise GitHubError(f"GitHub could not be reached: {exc}") from exc
    if res.status_code == 404:
        raise GitHubError("GitHub has no public issue or repository at that address.")
    if res.status_code in (403, 429):
        raise GitHubError("GitHub's hourly request limit is used up. Set GITHUB_TOKEN or try again later.")
    if res.status_code != 200:
        raise GitHubError(f"GitHub answered with HTTP {res.status_code}.")
    return res


def fetch_issue(url: str, base: str | None = None) -> Issue:
    repo, number = parse_issue_url(url)
    data = _get(f"/repos/{repo}/issues/{number}").json()
    if "pull_request" in data:
        raise GitHubError("That link is a pull request, not an issue.")
    if base is None:
        branch = _get(f"/repos/{repo}").json()["default_branch"]
        base = _get(f"/repos/{repo}/commits/{branch}").json()["sha"]
    return Issue(repo, number, data["title"], data.get("body") or "", data["html_url"], base, data["state"])


def fetch_file(repo: str, path: str, ref: str) -> str:
    return _get(f"/repos/{repo}/contents/{path}?ref={ref}", accept="application/vnd.github.raw+json").text
