import { parseIssue } from "./link";

export type Bug = { repo: string; number: number; title: string; url: string; why: string };

/** Keeps only entries that are what they should be. Titles are other people's words, so they are only ever shown as text. */
export function readBugs(list: unknown): Bug[] {
  const bugs = (list as { bugs?: unknown })?.bugs;
  if (!Array.isArray(bugs)) return [];
  return bugs.filter((b): b is Bug => {
    const link = typeof b?.url === "string" ? parseIssue(b.url) : null;
    return !!link && link.repo === b.repo && link.number === b.number && typeof b.title === "string" && typeof b.why === "string";
  }).slice(0, 12).map(({ repo, number, title, url, why }) => ({ repo, number, title: title.slice(0, 140), url, why: why.slice(0, 200) }));
}
