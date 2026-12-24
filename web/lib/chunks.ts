/** Which stretch of source code each shard of the bowl stands for. */
export const SHARDS = 26;
export type Chunk = { path: string; from: number; to: number };
export type SourceFile = { path: string; lines: number };

/** Cuts the files into 26 pieces, giving long files more of them. Files arrive largest first. */
export function chunksOf(files: SourceFile[], count = SHARDS): Chunk[] {
  const some = files.slice(0, count);
  if (!some.length) return [];
  const pieces = some.map(() => 1);
  for (let left = count - some.length; left > 0; left--) {
    // The next cut goes to whichever file has the longest pieces.
    let best = 0;
    some.forEach((f, i) => { if (f.lines / pieces[i] > some[best].lines / pieces[best]) best = i; });
    pieces[best]++;
  }
  return some.flatMap((f, i) => Array.from({ length: pieces[i] }, (_, k) => ({
    path: f.path, from: Math.floor((f.lines * k) / pieces[i]) + 1, to: Math.floor((f.lines * (k + 1)) / pieces[i]),
  })));
}

export function shardOf(chunks: Chunk[], path: string, line = 1): number | null {
  const own = chunks.map((c, i) => ({ c, i })).filter(({ c }) => c.path === path || path.endsWith(`/${c.path}`));
  if (!own.length) return null;
  return (own.find(({ c }) => line >= c.from && line <= c.to) ?? own.at(line > 1 ? -1 : 0)!).i;
}

/** First changed line of a unified diff. */
export function lineOf(diff = "") {
  const lines = diff.split("\n"), at = lines.findIndex((l) => l.startsWith("@@"));
  const start = Number(lines[at]?.match(/^@@ -(\d+)/)?.[1] ?? 1);
  const skip = lines.slice(at + 1).findIndex((l) => /^[+-]/.test(l));
  return start + Math.max(skip, 0);
}
