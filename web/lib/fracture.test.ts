import { describe, expect, it } from "vitest";
import { buildBowl, clipToDisc, hash } from "./fracture";

describe("the broken bowl", () => {
  const bowl = buildBowl(hash("soupsieve-314"));

  it("breaks into shards that cover the whole bowl", () => {
    expect(bowl.shards.length).toBeGreaterThan(18);
    const area = bowl.shards.reduce((s, x) => s + x.area, 0);
    expect(area).toBeGreaterThan(Math.PI * 0.99);
    expect(area).toBeLessThan(Math.PI * 1.001);
  });

  it("has only finite numbers and valid indices", () => {
    for (const m of [bowl.seam, ...bowl.shards.flatMap((s) => [s.glaze, s.clay])]) {
      expect(m.position.every(Number.isFinite)).toBe(true);
      expect(m.normal.every(Number.isFinite)).toBe(true);
      expect(Math.max(...m.index)).toBeLessThan(m.position.length / 3);
    }
  });

  it("lets gold reach every crack, starting from the point of impact", () => {
    expect(Math.min(...bowl.seam.dist)).toBeCloseTo(0, 1);
    expect(Math.max(...bowl.seam.dist)).toBeLessThanOrEqual(1.0001);
    expect(bowl.seam.dist.length).toBe(bowl.seam.position.length / 3);
  });

  it("is the same every time for the same run, and different for another", () => {
    expect(buildBowl(7).shards[0].center).toEqual(buildBowl(7).shards[0].center);
    expect(buildBowl(7).shards[0].center).not.toEqual(buildBowl(8).shards[0].center);
  });

  it("clips to the disc", () => {
    for (const [x, y] of clipToDisc([[-2, -2], [2, -2], [2, 2], [-2, 2]])) expect(Math.hypot(x, y)).toBeCloseTo(1, 2);
  });
});
