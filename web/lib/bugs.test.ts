import { expect, test } from "vitest";
import { readBugs } from "./bugs";

const bug = { repo: "a/b", number: 3, title: "Wrong", url: "https://github.com/a/b/issues/3", why: "Short." };

test("only entries whose link matches are kept", () => {
  expect(readBugs({ bugs: [bug, { ...bug, number: 4 }, { ...bug, url: "https://example.com/a/b/issues/3" }, null, "x"] })).toEqual([bug]);
  expect(readBugs(null)).toEqual([]);
  expect(readBugs({ bugs: "no" })).toEqual([]);
});
