const LINK = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d{1,9})(?:[/?#].*)?$/;

export function parseIssue(url: string): { repo: string; number: number } | null {
  const m = url.trim().match(LINK);
  return m ? { repo: m[1], number: Number(m[2]) } : null;
}
