import { describe, expect, it } from "vitest";
import { conclusion, poseAt, type RunEvent } from "./run";

const events: RunEvent[] = [
  { t: 0, kind: "issue" },
  { t: 1, kind: "files", files: [{ path: "src/a.py", lines: 90 }, { path: "src/b.py", lines: 10 }] },
  { t: 2, kind: "stage", stage: "reproduce" },
  { t: 3, kind: "tool", tool: "read_file", args: { path: "src/b.py" } },
  { t: 4, kind: "gate", gate: "reproduction", ok: true },
  { t: 5, kind: "edit", path: "src/b.py" },
  { t: 6, kind: "verdict", verdict: "verified" },
];
const good = { events, verdict: "verified" as const, judge: { solved: true, passed: 1, needed: 1, broke: 0 } };

describe("the bowl follows the evidence", () => {
  it("points at the file being read", () => expect(poseAt(good, 3)).toMatchObject({ target: 1, read: [1], spread: 1, flow: 0 }));
  it("closes as the bug is proven and edited", () => {
    expect(poseAt(good, 4).spread).toBeLessThan(1);
    expect(poseAt(good, 5)).toMatchObject({ bug: 1, flow: 0 });
  });
  it("runs gold only at a proven verdict", () => expect(poseAt(good, 6)).toMatchObject({ spread: 0, flow: 1 }));
  it("never fills the cracks when the maintainers' tests fail", () => {
    const bad = { ...good, judge: { solved: false, passed: 0, needed: 1, broke: 0 } };
    expect(poseAt(bad, 6).flow).toBeLessThan(1);
    expect(conclusion(bad).mended).toBe(false);
  });
  it("stays broken without a fix", () => {
    const bad = { events: [...events.slice(0, 5), { t: 6, kind: "verdict", verdict: "reproduced" as const }], verdict: "reproduced" as const, judge: null };
    expect(poseAt(bad, 9)).toMatchObject({ flow: 0, spread: 0.62 });
  });
});
