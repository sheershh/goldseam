import { expect, test } from "vitest";
import { DAY, explain, refusal, type Past } from "./fair";
import { parseIssue } from "./link";

const now = 1_800_000_000_000, hour = 3600_000;
const run = (ago: number, over: Partial<Past> = {}): Past => ({ started: now - ago * hour, visitor: "other", status: "done", problem: null, ...over });

test("a quiet day lets a visitor start", () => expect(refusal([], "me", false, now)).toBeNull());
test("one run at a time, even for the owner", () => expect(refusal([run(0.1, { status: "running" })], "me", true, now)?.reason).toBe("busy"));
test("one new bug per visitor a day", () => {
  expect(refusal([run(5, { visitor: "me" })], "me", false, now)).toEqual({ reason: "yours", opens: now - 5 * hour + DAY });
  expect(refusal([run(5, { visitor: "me", status: "failed", problem: "error" })], "me", false, now)).toBeNull();
});
test("the daily cap keeps one run back for the owner", () => {
  const three = [run(1), run(9), run(5)];
  expect(refusal(three, "me", false, now)).toEqual({ reason: "day", opens: now - 9 * hour + DAY });
  expect(refusal(three, "me", true, now)).toBeNull();
  expect(refusal([...three, run(2)], "me", true, now)?.reason).toBe("day");
  // With four runs behind it, the public cap opens only when two of them are a day old.
  expect(refusal([...three, run(2)], "me", false, now)?.opens).toBe(now - 5 * hour + DAY);
});
test("the model's own limit closes the box for everyone for a while", () => {
  const cut = { status: "failed", problem: "limit" };
  expect(refusal([run(1, cut)], "me", true, now)).toEqual({ reason: "day", opens: now + 2 * hour });
  expect(refusal([run(4, cut)], "me", false, now)).toBeNull();
});
test("the message says when it opens", () => {
  expect(explain({ reason: "day", opens: now + 5.2 * hour }, now)).toContain("in about 6 hours");
  expect(explain({ reason: "yours", opens: now + 60_000 }, now)).toContain("within the hour");
});
test("only issue links are accepted", () => {
  expect(parseIssue(" github.com/a/b.c/issues/12#x ")).toEqual({ repo: "a/b.c", number: 12 });
  for (const bad of ["https://github.com/a/b/pull/1", "https://evil.com/github.com/a/b/issues/1", "https://github.com/a/b/issues/1x", "x"]) expect(parseIssue(bad)).toBeNull();
});
