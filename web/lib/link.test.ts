import { expect, test } from "vitest";
import { linkedIssue, parseIssue, parsePull, touchesSource } from "./link";

test("issue and pull request links are told apart", () => {
  expect(parsePull("https://github.com/a/b/pull/12/files")).toEqual({ repo: "a/b", number: 12 });
  expect(parsePull("github.com/a/b/issues/12")).toBeNull();
  expect(parseIssue("https://github.com/a/b/pull/12")).toBeNull();
});
test("the issue a pull request closes is found, and only in the same project", () => {
  expect(linkedIssue("a/b", "Fixes #12")).toBe(12);
  expect(linkedIssue("a/b", "resolves https://github.com/A/B/issues/7.")).toBe(7);
  expect(linkedIssue("a/b", "Fixes c/d#3, closes a/b#4")).toBe(4);
  expect(linkedIssue("a/b", "<!-- Fixes #1 --> See #2")).toBeNull();
});
test("a change to tests or documents alone is not a fix", () => {
  const diff = (p: string) => `diff --git a/${p} b/${p}\n`;
  expect(touchesSource(diff("tests/test_a.py") + diff("README.md"))).toBe(false);
  expect(touchesSource(diff("tests/test_a.py") + diff("src/a.py"))).toBe(true);
});
