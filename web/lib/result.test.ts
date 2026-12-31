import { expect, test } from "vitest";
import { answer, beside, checked, checkPhaseOf, phaseOf, proof, type Check, type Outcome } from "./result";
import type { RunEvent } from "./run";

const e = (kind: string, over: Partial<RunEvent> = {}): RunEvent => ({ t: 0, kind, ...over });
const out = (over: Partial<Outcome> = {}): Outcome => ({ verdict: "verified", reason: "", patch: "x", test: "t", summary: "", winner: 2, baseline_passed: 1200, ...over });

test("the plain steps follow what happened", () => {
  const all = [e("issue"), e("attempt"), e("gate", { gate: "reproduction", ok: true }), e("gate", { gate: "repair", ok: false }), e("gate", { gate: "repair", ok: true }), e("attempt")];
  expect(all.map((_, i) => phaseOf(all.slice(0, i + 1)))).toEqual([0, 1, 2, 2, 3, 1]);
});
test("only a verified repair is said to pass, and none is called certain", () => {
  expect(answer(out()).good).toBe(true);
  for (const verdict of ["unconfirmed", "reproduced", "unproven"] as const) {
    const a = answer(out({ verdict }));
    expect(a.good).toBe(false);
    expect(a.title).not.toContain("passed every check");
  }
});
test("a separate attempt is only mentioned when it agreed with this repair", () => {
  expect(proof(out(), [e("cross", { patch: 2, test: 1, ok: true })])).toHaveLength(3);
  expect(proof(out(), [e("cross", { patch: 1, test: 2, ok: true }), e("cross", { patch: 2, test: 1, ok: false })])).toHaveLength(2);
  expect(proof(out({ patch: "" }), [])).toEqual([]);
  expect(proof(out({ baseline_passed: 0 }), [])[1]).toContain("no tests");
});
test("side effects are reported, and never claimed to be absent when they were not checked", () => {
  expect(beside(out())).toBeNull();
  expect(beside(out({ tried: 0 }))).toContain("not checked");
  expect(beside(out({ tried: 1200, changed: 0 }))).toContain("same answer");
  expect(beside(out({ tried: 1200, changed: 14 }))).toContain("14 now give something else");
});
test("a check never says that a fix is right, only that it looks right", () => {
  const c = (verdict: Check["verdict"]) => checked({ verdict } as Check).title;
  expect([c("holds"), c("fails"), c("unclear")]).toEqual(["It looks right", "It breaks existing tests", "We can't tell"]);
  const all = [e("files"), e("attempt"), e("fix"), e("exam"), e("stage", { stage: "beside" })];
  expect(all.map((_, i) => checkPhaseOf(all.slice(0, i + 1)))).toEqual([0, 1, 2, 2, 3]);
});
