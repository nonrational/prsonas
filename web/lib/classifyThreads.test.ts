import { describe, expect, it, vi } from "vitest";
import { parseHints, type ClassifiableThread } from "./classifyThreads";

const expected: ClassifiableThread[] = [
  { threadId: 1, path: "a.ts", comments: [{ author: "a", body: "x" }] },
  { threadId: 2, path: "b.ts", comments: [{ author: "b", body: "y" }] },
];

describe("parseHints", () => {
  it("parses a clean JSON array", () => {
    const raw = '[{"threadId":1,"verdict":"likelyGood","rationale":"teaches"},{"threadId":2,"verdict":"likelyBad","rationale":"lgtm"}]';
    expect(parseHints(raw, expected)).toEqual([
      { threadId: 1, verdict: "likelyGood", rationale: "teaches" },
      { threadId: 2, verdict: "likelyBad", rationale: "lgtm" },
    ]);
  });
  it("strips markdown fences", () => {
    const raw = '```json\n[{"threadId":1,"verdict":"unsure","rationale":""},{"threadId":2,"verdict":"unsure","rationale":""}]\n```';
    expect(parseHints(raw, expected).map((h) => h.verdict)).toEqual(["unsure", "unsure"]);
  });
  it("degrades unparseable output to all-unsure", () => {
    expect(parseHints("I think thread 1 is good", expected).map((h) => h.verdict)).toEqual([
      "unsure",
      "unsure",
    ]);
  });
  it("fills missing ids and drops unknown verdicts as unsure", () => {
    const raw = '[{"threadId":1,"verdict":"amazing","rationale":"?"}]';
    const hints = parseHints(raw, expected);
    expect(hints).toHaveLength(2);
    expect(hints.every((h) => h.verdict === "unsure")).toBe(true);
  });
  it("ignores hallucinated ids not in the batch", () => {
    const raw = '[{"threadId":99,"verdict":"likelyGood","rationale":"?"},{"threadId":1,"verdict":"likelyGood","rationale":"ok"},{"threadId":2,"verdict":"unsure","rationale":""}]';
    const hints = parseHints(raw, expected);
    expect(hints.map((h) => h.threadId)).toEqual([1, 2]);
  });
});

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = {
      create: vi.fn().mockRejectedValue(new Error("api unavailable")),
    };
  },
}));

describe("classifyThreads", () => {
  it("degrades a batch to all-unsure when the API call throws", async () => {
    const { classifyThreads } = await import("./classifyThreads");
    const hints = await classifyThreads(expected);
    expect(hints).toEqual([
      { threadId: 1, verdict: "unsure", rationale: "classifier unavailable" },
      { threadId: 2, verdict: "unsure", rationale: "classifier unavailable" },
    ]);
  });
});
