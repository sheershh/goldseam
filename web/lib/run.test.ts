import { describe, expect, it } from "vitest";
import { chunksOf, lineOf, shardOf } from "./chunks";
import { conclusion, poseAt, winningSpan, type RunEvent } from "./run";

const events: RunEvent[] = [
  { t: 0, kind: "issue" },
  { t: 1, kind: "files", files: [{ path: "src/a.py", lines: 250 }, { path: "src/b.py", lines: 10 }] },
  { t: 2, kind: "attempt", n: 1 },
  { t: 3, kind: "tool", tool: "read_file", args: { path: "src/b.py" } },
  { t: 4, kind: "gate", gate: "reproduction", ok: true },
  { t: 5, kind: "edit", path: "src/b.py" },
  { t: 6, kind: "verdict", verdict: "verified" },
];
const good = { events, verdict: "verified" as const, judge: { solved: true, passed: 1, needed: 1, broke: 0 } };

describe("the bowl follows the evidence", () => {
  it("points at the file being read", () => expect(poseAt(good, 3)).toMatchObject({ target: 25, read: [25], spread: 1, flow: 0 }));
  it("closes as the bug is proven and edited", () => {
    expect(poseAt(good, 4).spread).toBeLessThan(1);
    expect(poseAt(good, 5)).toMatchObject({ bug: 25, flow: 0 });
  });
  it("runs gold only at a proven verdict", () => expect(poseAt(good, 6)).toMatchObject({ spread: 0, flow: 1 }));
  it("never fills the cracks when the maintainers' tests fail", () => {
    const bad = { ...good, judge: { solved: false, passed: 0, needed: 1, broke: 0 } };
    expect(poseAt(bad, 6).flow).toBeLessThan(1);
    expect(conclusion(bad).mended).toBe(false);
  });
  it("starts each attempt from pieces and closes for the cross-check", () => {
    const more: RunEvent[] = [...events.slice(0, 6), { t: 6, kind: "attempt_end", n: 1 }, { t: 7, kind: "attempt", n: 2 }, { t: 8, kind: "attempt_end", n: 2 }, { t: 9, kind: "cross", patch: 1, test: 2, ok: false }, { t: 10, kind: "verdict", verdict: "unconfirmed" }];
    const run = { ...good, events: more, verdict: "unconfirmed" as const, winner: 2 };
    expect(poseAt(run, 7)).toMatchObject({ spread: 1, read: [], bug: null });
    expect(poseAt(run, 10)).toMatchObject({ flow: 0 });
    expect(poseAt(run, 10).spread).toBeGreaterThan(0);
    expect(conclusion(run).mended).toBe(false);
    expect(winningSpan(run)).toEqual([7, 8]);
  });
  it("stays broken without a fix", () => {
    const bad = { events: [...events.slice(0, 5), { t: 6, kind: "verdict", verdict: "reproduced" as const }], verdict: "reproduced" as const, judge: null };
    expect(poseAt(bad, 9)).toMatchObject({ flow: 0, spread: 0.62 });
  });
});

describe("shards are stretches of code", () => {
  const files = [{ path: "big.py", lines: 1000 }, { path: "small.py", lines: 20 }];
  const c = chunksOf(files);
  it("covers every line once and gives long files more shards", () => {
    expect(c).toHaveLength(26);
    expect(c.filter((x) => x.path === "small.py")).toEqual([{ path: "small.py", from: 1, to: 20 }]);
    const big = c.filter((x) => x.path === "big.py");
    expect(big[0].from).toBe(1);
    expect(big.at(-1)!.to).toBe(1000);
    big.slice(1).forEach((x, i) => expect(x.from).toBe(big[i].to + 1));
  });
  it("finds the shard for a line", () => {
    const i = shardOf(c, "big.py", 500)!;
    expect(c[i].from).toBeLessThanOrEqual(500);
    expect(c[i].to).toBeGreaterThanOrEqual(500);
    expect(shardOf(c, "none.py")).toBeNull();
  });
  it("reads the first changed line from a diff", () => expect(lineOf("--- a\n+++ a\n@@ -497,4 +497,7 @@\n ctx\n-old\n+new")).toBe(498));
});
