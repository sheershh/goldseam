import "server-only";

export type Issue = { repo: string; number: number; title: string; body: string; url: string; base: string; state: string };
const MOST_KB = 150_000;

/** A reason to show the visitor. */
export class Refused extends Error {}

async function get(path: string) {
  const headers: Record<string, string> = { accept: "application/vnd.github+json", "user-agent": "goldseam" };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(`https://api.github.com${path}`, { headers, cache: "no-store", signal: AbortSignal.timeout(10_000) })
    .catch(() => { throw new Refused("GitHub did not answer. Try again in a minute."); });
  if ([404, 410, 451].includes(res.status)) throw new Refused("GitHub has no public issue at that address.");
  if (res.status === 403 || res.status === 429) throw new Refused("GitHub is limiting how often we may ask. Try again in a few minutes.");
  if (!res.ok) throw new Refused(`GitHub answered with an error (${res.status}). Try again in a minute.`);
  return res.json();
}

/** Everything that can rule a bug out is checked here, before any of the day's allowance is spent. */
export async function readIssue(repo: string, number: number): Promise<Issue> {
  const [issue, home] = await Promise.all([get(`/repos/${repo}/issues/${number}`), get(`/repos/${repo}`)]);
  if (issue.pull_request) throw new Refused("That link is a pull request. Paste the link of the issue instead.");
  if (home.private) throw new Refused("That project is private, so Goldseam cannot read it.");
  if (home.language !== "Python") throw new Refused(`Goldseam only works on Python projects, and this one is mostly ${home.language ?? "something else"}.`);
  if (home.size > MOST_KB) throw new Refused("That project is too big for the free machine this runs on. Smaller libraries work best.");
  if (!issue.body || issue.body.trim().length < 40) throw new Refused("That issue has almost no description, so there is nothing to work from.");
  const commit = await get(`/repos/${home.full_name}/commits/${encodeURIComponent(home.default_branch)}`);
  return {
    repo: home.full_name, number, title: String(issue.title).slice(0, 300), body: String(issue.body).slice(0, 20_000),
    url: `https://github.com/${home.full_name}/issues/${number}`, base: commit.sha, state: issue.state,
  };
}
