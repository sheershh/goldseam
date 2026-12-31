import "server-only";
import { linkedIssue, touchesSource } from "./link";

export type Issue = { repo: string; number: number; title: string; body: string; url: string; base: string; state: string; pull?: Pull };
/** Somebody's fix for the issue. */
export type Pull = { number: number; title: string; url: string; head: string };
const MOST_KB = 150_000, MOST_DIFF = 60_000;

/** A reason to show the visitor. */
export class Refused extends Error {}

async function get(path: string, accept = "application/vnd.github+json") {
  const headers: Record<string, string> = { accept, "user-agent": "goldseam" };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(`https://api.github.com${path}`, { headers, cache: "no-store", signal: AbortSignal.timeout(10_000) })
    .catch(() => { throw new Refused("GitHub did not answer. Try again in a minute."); });
  if ([404, 410, 451].includes(res.status)) throw new Refused("GitHub has no public issue at that address.");
  if (res.status === 403 || res.status === 429) throw new Refused("GitHub is limiting how often we may ask. Try again in a few minutes.");
  if (!res.ok) throw new Refused(`GitHub answered with an error (${res.status}). Try again in a minute.`);
  return accept.endsWith("diff") ? res.text() : res.json();
}

/** Everything that can rule a bug out is checked here, before any of the day's allowance is spent. */
export async function readIssue(repo: string, number: number, base?: string): Promise<Issue> {
  const [issue, home] = await Promise.all([get(`/repos/${repo}/issues/${number}`), get(`/repos/${repo}`)]);
  if (issue.pull_request) throw new Refused("That link is a pull request. Paste the link of the issue instead.");
  if (home.private) throw new Refused("That project is private, so Goldseam cannot read it.");
  if (home.language !== "Python") throw new Refused(`Goldseam only works on Python projects, and this one is mostly ${home.language ?? "something else"}.`);
  if (home.size > MOST_KB) throw new Refused("That project is too big for the free machine this runs on. Smaller libraries work best.");
  if (!issue.body || issue.body.trim().length < 40) throw new Refused("That issue has almost no description, so there is nothing to work from.");
  const commit = base ? { sha: base } : await get(`/repos/${home.full_name}/commits/${encodeURIComponent(home.default_branch)}`);
  return {
    repo: home.full_name, number, title: String(issue.title).slice(0, 300), body: String(issue.body).slice(0, 20_000),
    url: `https://github.com/${home.full_name}/issues/${number}`, base: commit.sha, state: issue.state,
  };
}

/** A pull request, the issue it says it fixes, and its changes against the commit it started from. */
export async function readPull(repo: string, number: number): Promise<{ issue: Issue; patch: string }> {
  const [pull, patch] = await Promise.all([get(`/repos/${repo}/pulls/${number}`), get(`/repos/${repo}/pulls/${number}`, "application/vnd.github.diff")]);
  const home: string = pull.base.repo.full_name;
  const closes = linkedIssue(home, `${pull.title}\n${pull.body ?? ""}`);
  if (!closes) throw new Refused("That pull request does not say which issue it fixes, for example \"Fixes #12\", so there is nothing to check it against.");
  if (!touchesSource(patch)) throw new Refused("That pull request does not change any Python code outside the tests.");
  if (patch.length > MOST_DIFF) throw new Refused("That pull request is too big to check here.");
  // The project may have moved on since, so the change is tried on the commit it was made from.
  const both = await get(`/repos/${home}/compare/${pull.base.sha}...${pull.head.sha}`);
  const issue = await readIssue(home, closes, both.merge_base_commit.sha);
  return { patch, issue: { ...issue, pull: { number, title: String(pull.title).slice(0, 300), url: `https://github.com/${home}/pull/${number}`, head: pull.head.sha } } };
}
