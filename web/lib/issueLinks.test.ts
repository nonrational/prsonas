import { describe, expect, it } from "vitest";
import { parseClosingIssueRefs } from "./issueLinks";

describe("parseClosingIssueRefs", () => {
  it("matches all GitHub closing keywords", () => {
    expect(parseClosingIssueRefs("Closes #12")).toEqual([12]);
    expect(parseClosingIssueRefs("fixed #7 in this change")).toEqual([7]);
    expect(parseClosingIssueRefs("Resolves: #33")).toEqual([33]);
  });
  it("collects and dedupes multiple refs", () => {
    expect(parseClosingIssueRefs("Fixes #3 and closes #12, also fixes #3")).toEqual([3, 12]);
  });
  it("ignores bare refs and keyword-like words", () => {
    expect(parseClosingIssueRefs("See #99 for context; the fixture #9 test")).toEqual([]);
    expect(parseClosingIssueRefs("prefix #12")).toEqual([]);
  });
  it("handles null/empty bodies", () => {
    expect(parseClosingIssueRefs(null)).toEqual([]);
    expect(parseClosingIssueRefs("")).toEqual([]);
  });
});
