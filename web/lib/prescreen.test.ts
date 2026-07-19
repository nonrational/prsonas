import { describe, expect, it } from "vitest";
import { isBot, prescreenRoot } from "./prescreen";

describe("isBot", () => {
  it("flags GitHub App bots by user.type", () => {
    expect(isBot({ type: "Bot", login: "dependabot" })).toBe(true);
  });
  it("flags legacy bots by [bot] login suffix", () => {
    expect(isBot({ type: "User", login: "renovate[bot]" })).toBe(true);
  });
  it("passes humans", () => {
    expect(isBot({ type: "User", login: "nateberkopec" })).toBe(false);
  });
  it("handles null user", () => {
    expect(isBot(null)).toBe(false);
  });
});

describe("prescreenRoot", () => {
  const human = { type: "User", login: "alice" };

  it("flags bot-authored roots", () => {
    expect(prescreenRoot("anything at all", { type: "Bot", login: "x" })).toBe("bot");
  });
  it("flags suggestion-only roots", () => {
    expect(prescreenRoot("```suggestion\nfoo()\n```", human)).toBe("suggestion-only");
  });
  it("flags single-word roots", () => {
    expect(prescreenRoot("lgtm", human)).toBe("single-word");
    expect(prescreenRoot("  Done.  ", human)).toBe("single-word");
    expect(prescreenRoot("+1", human)).toBe("single-word");
  });
  it("flags nit-prefixed roots", () => {
    expect(prescreenRoot("nit: rename this", human)).toBe("nit");
    expect(prescreenRoot("Style, please align these", human)).toBe("nit");
  });
  it("passes substantive roots", () => {
    expect(
      prescreenRoot("This races with the reaper thread because the mutex is released early.", human),
    ).toBe(null);
  });
  it("does not flag suggestion blocks mid-comment", () => {
    expect(prescreenRoot("Consider this instead:\n```suggestion\nfoo()\n```", human)).toBe(null);
  });
});
