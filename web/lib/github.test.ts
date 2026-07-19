import type { Octokit } from "@octokit/rest";
import { describe, expect, it } from "vitest";
import { buildThreadsForPr, fetchPrContext } from "./github";

describe("buildThreadsForPr", () => {
  it("stamps the root comment's prescreen verdict on each thread", () => {
    const pr = { number: 1, title: "t", html_url: "https://github.com/o/r/pull/1" };
    const threads = buildThreadsForPr(pr, [
      { id: 1, path: "a.ts", body: "lgtm", created_at: "2026-01-01T00:00:00Z", html_url: "", user: { login: "a", type: "User" } },
      { id: 2, in_reply_to_id: 1, path: "a.ts", body: "thanks for checking the retry path", created_at: "2026-01-02T00:00:00Z", html_url: "", user: { login: "b" } },
      { id: 3, path: "b.ts", body: "This allocation happens per-request; hoist it out of the loop.", created_at: "2026-01-01T00:00:00Z", html_url: "", user: { login: "c", type: "User" } },
    ]);
    const byId = new Map(threads.map((t) => [t.threadId, t]));
    expect(byId.get(1)!.prescreen).toBe("single-word");
    expect(byId.get(3)!.prescreen).toBeNull();
  });
});

// Minimal fake Octokit — only the two methods fetchPrContext actually calls.
type FakeIssue = { title?: string; body?: string | null; pull_request?: object };
type FakeComment = { user: { login?: string; type?: string } | null; body: string; created_at: string };

function fakeOctokit(opts: {
  getIssue?: (issueNumber: number) => FakeIssue | Promise<FakeIssue>;
  listComments?: (issueNumber: number) => FakeComment[] | Promise<FakeComment[]>;
  onGetCalled?: () => void;
}): Octokit {
  return {
    rest: {
      issues: {
        get: async ({ issue_number }: { issue_number: number }) => {
          opts.onGetCalled?.();
          const issue = await (opts.getIssue?.(issue_number) ?? { title: "", body: "" });
          return { data: issue };
        },
        listComments: async ({ issue_number }: { issue_number: number }) => {
          const comments = await (opts.listComments?.(issue_number) ?? []);
          return { data: comments };
        },
      },
    },
  } as unknown as Octokit;
}

describe("fetchPrContext", () => {
  it("resolves closing refs, filters bots, and truncates long bodies", async () => {
    const longBody = "x".repeat(4001);
    const gh = fakeOctokit({
      getIssue: () => ({ title: "The real bug", body: longBody }),
      listComments: () => [
        { user: { login: "alice", type: "User" }, body: "human comment", created_at: "2026-01-01T00:00:00Z" },
        { user: { login: "botty", type: "Bot" }, body: "bot comment", created_at: "2026-01-01T00:00:01Z" },
      ],
    });

    const result = await fetchPrContext(gh, "o", "r", { number: 7, body: "Fixes #42" });

    expect(result.body).toBe("Fixes #42");
    expect(result.linkedIssues).toHaveLength(1);
    const issue = result.linkedIssues[0];
    expect(issue.number).toBe(42);
    expect(issue.title).toBe("The real bug");
    expect(issue.body.endsWith("…[truncated]")).toBe(true);
    expect(issue.body).toBe(`${longBody.slice(0, 4000)}\n…[truncated]`);
    expect(issue.comments).toEqual([
      { author: "alice", body: "human comment", createdAt: "2026-01-01T00:00:00Z" },
    ]);
  });

  it("skips a closing ref that resolves to a PR instead of an issue", async () => {
    const gh = fakeOctokit({
      getIssue: () => ({ title: "Actually a PR", body: "", pull_request: {} }),
      listComments: () => [],
    });

    const result = await fetchPrContext(gh, "o", "r", { number: 8, body: "Closes #99" });

    expect(result.linkedIssues).toEqual([]);
  });

  it("degrades to an empty linkedIssues list instead of throwing when the API call fails", async () => {
    const gh = fakeOctokit({
      getIssue: () => {
        throw new Error("boom");
      },
    });

    await expect(fetchPrContext(gh, "o", "r", { number: 9, body: "Fixes #5" })).resolves.toEqual({
      prNumber: 9,
      body: "Fixes #5",
      linkedIssues: [],
    });
  });

  it("makes no issue calls when the PR body has no closing refs", async () => {
    let getCalled = false;
    const gh = fakeOctokit({ onGetCalled: () => (getCalled = true) });

    const result = await fetchPrContext(gh, "o", "r", { number: 10, body: "just a description" });

    expect(result.linkedIssues).toEqual([]);
    expect(getCalled).toBe(false);
  });
});
