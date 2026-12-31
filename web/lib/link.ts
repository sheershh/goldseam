const LINK = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d{1,9})(?:[/?#].*)?$/;

export function parseIssue(url: string): { repo: string; number: number } | null {
  const m = url.trim().match(LINK);
  return m ? { repo: m[1], number: Number(m[2]) } : null;
}
const PULL = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d{1,9})(?:[/?#].*)?$/;

export function parsePull(url: string): { repo: string; number: number } | null {
  const m = url.trim().match(PULL);
  return m ? { repo: m[1], number: Number(m[2]) } : null;
}

const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/|([\w.-]+\/[\w.-]+)?#)(\d+)\b/gi;

/** The first issue a pull request says it closes, if that issue is in the same repository. */
export function linkedIssue(repo: string, text: string): number | null {
  for (const m of text.replace(/<!--[\s\S]*?-->/g, "").matchAll(CLOSES)) {
    if ((m[1] ?? m[2] ?? repo).toLowerCase() === repo.toLowerCase()) return Number(m[3]);
  }
  return null;
}

/** Whether a diff changes Python code that is not a test. */
export function touchesSource(diff: string): boolean {
  return [...diff.matchAll(/^diff --git "?a\/.+?"? "?b\/(.+?)"?$/gm)].some(([, path]) =>
    path.endsWith(".py") && !/(^|\/)(tests?|testing)(\/|$)|(^|\/)(test_[^/]*|[^/]*_test|conftest)\.py$/.test(path));
}
