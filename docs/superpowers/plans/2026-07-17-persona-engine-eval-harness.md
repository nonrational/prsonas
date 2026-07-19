# Persona Engine + Eval Harness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enrich ingestion (linked issues, pre-filters), rebuild distillation as reviewer instructions, and add a held-out-PR eval harness that scores steered vs baseline reviews — per the approved spec at `docs/superpowers/specs/2026-07-17-persona-engine-eval-harness-design.md`.

**Architecture:** All app code lives in `web/` (Next.js 16 App Router, single stateful `LandingExperience`). New pure modules (`prescreen`, `issueLinks`, `sample`, hint parsing, score math) are unit-tested with vitest. The eval harness is four CLI scripts under `web/eval/` run via tsx, sharing types and clients through `web/eval/shared.ts`. Everything degrades gracefully: hints and issue context are enrichment, never blockers.

**Tech Stack:** Next.js 16, TypeScript 5, Octokit, `@anthropic-ai/sdk`, vitest (new), tsx (new), Playwright (existing e2e).

## Global Constraints

- All commands run from `web/` unless stated. Package manager is **pnpm**. Node 26.2.0 (`.tool-versions`).
- `pnpm build` is the typecheck; there is no separate `tsc` script.
- Commit messages: plain descriptive sentences, **never** Conventional Commit prefixes (`feat:`, `fix:` are banned in this repo). End every commit message with the `Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>` trailer.
- **Before Task 6:** the working tree may hold pre-existing uncommitted changes to `web/components/TriageView.tsx` and `CLAUDE.md`, plus untracked `docs/agents/`. Do not sweep them into task commits — `git add` only the files each task names. If `TriageView.tsx` is dirty when Task 6 starts, ask the user whether to commit that change separately first.
- Models are fixed by the spec: generation `claude-sonnet-4-6` (eval flag-overridable), classifier `claude-haiku-4-5`, judge `claude-opus-4-8`. Do not substitute.
- New TriageView props must be **optional** — `web/app/triage/page.tsx` renders it with only `threads` + `storageKey`.
- Env: `GITHUB_TOKEN` and `ANTHROPIC_API_KEY` live in `web/.env.local`. Next.js loads it automatically; eval scripts load it via node's `--env-file-if-exists`.
- Update `PROJECT.md` only in Task 14 (repo convention: new items at section bottoms, `[x]` + SHA when done).

---

### Task 1: Unit-test infra + pre-screen module

**Files:**
- Modify: `web/package.json` (add vitest, `test:unit` script)
- Create: `web/vitest.config.ts`
- Create: `web/lib/prescreen.ts`
- Create: `web/lib/prescreen.test.ts`
- Modify: `web/lib/github.ts:43-48` (delete local `isBot`, import from prescreen)

**Interfaces:**
- Consumes: nothing new.
- Produces: `type PrescreenReason = "bot" | "suggestion-only" | "single-word" | "nit"`, `isBot(user: {type?: string; login?: string} | null | undefined): boolean`, `prescreenRoot(body: string, user: CommentUser): PrescreenReason | null` — used by Tasks 3, 6, 10.

- [ ] **Step 1: Install vitest and add the script**

```bash
cd web && pnpm add -D vitest
```

In `web/package.json` scripts, after `"test:e2e"`:

```json
    "test:e2e": "playwright test",
    "test:unit": "vitest run"
```

- [ ] **Step 2: Create `web/vitest.config.ts`**

```ts
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    include: ["lib/**/*.test.ts", "eval/**/*.test.ts"],
  },
});
```

- [ ] **Step 3: Write the failing test — `web/lib/prescreen.test.ts`**

```ts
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
```

- [ ] **Step 4: Run test to verify it fails**

Run: `pnpm test:unit`
Expected: FAIL — cannot resolve `./prescreen`.

- [ ] **Step 5: Write `web/lib/prescreen.ts`**

```ts
export type PrescreenReason = "bot" | "suggestion-only" | "single-word" | "nit";

export type CommentUser = { type?: string; login?: string } | null | undefined;

export function isBot(user: CommentUser): boolean {
  if (!user) return false;
  if (user.type === "Bot") return true;
  if (user.login && /\[bot\]$/.test(user.login)) return true;
  return false;
}

// Mechanical-noise screen for a thread's ROOT comment. First match wins.
// Applied to roots only — a terse reply ("done") under a substantive root is
// part of a conversation worth keeping.
export function prescreenRoot(body: string, user: CommentUser): PrescreenReason | null {
  if (isBot(user)) return "bot";
  const trimmed = body.trim();
  if (trimmed.startsWith("```suggestion")) return "suggestion-only";
  if (/^[\w'!.+-]+$/.test(trimmed)) return "single-word";
  if (/^(nit|style)[:,\s]/i.test(trimmed)) return "nit";
  return null;
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `pnpm test:unit`
Expected: PASS (10 tests).

- [ ] **Step 7: Point `github.ts` at the shared `isBot`**

In `web/lib/github.ts`: delete the local `isBot` function (lines 43–48) and add at the top, after the Octokit import:

```ts
import { isBot } from "./prescreen";
```

- [ ] **Step 8: Verify the app still typechecks**

Run: `pnpm build`
Expected: build succeeds.

- [ ] **Step 9: Commit**

```bash
git add package.json pnpm-lock.yaml vitest.config.ts lib/prescreen.ts lib/prescreen.test.ts lib/github.ts
git commit -m "Add vitest and a regex pre-screen module for review-thread roots"
```

---

### Task 2: Closing-keyword issue-link parser

**Files:**
- Create: `web/lib/issueLinks.ts`
- Create: `web/lib/issueLinks.test.ts`

**Interfaces:**
- Produces: `parseClosingIssueRefs(prBody: string | null | undefined): number[]` — deduped, same-repo issue numbers. Used by Task 3.

- [ ] **Step 1: Write the failing test — `web/lib/issueLinks.test.ts`**

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test:unit`
Expected: FAIL — cannot resolve `./issueLinks`.

- [ ] **Step 3: Write `web/lib/issueLinks.ts`**

```ts
// GitHub's closing keywords (close/closes/closed, fix/fixes/fixed,
// resolve/resolves/resolved) followed by a same-repo #N reference.
// Cross-repo (owner/repo#N) and URL forms are deliberately not matched.
// https://docs.github.com/en/issues/tracking-your-work-with-issues/linking-a-pull-request-to-an-issue
const CLOSING_REF = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)/gi;

export function parseClosingIssueRefs(prBody: string | null | undefined): number[] {
  if (!prBody) return [];
  const refs = new Set<number>();
  for (const match of prBody.matchAll(CLOSING_REF)) {
    refs.add(Number(match[1]));
  }
  return [...refs];
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test:unit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/issueLinks.ts lib/issueLinks.test.ts
git commit -m "Parse closing-keyword issue references from PR bodies"
```

---

### Task 3: Ingestion enrichment — PR context, linked issues, prescreen flags

**Files:**
- Modify: `web/lib/github.ts`
- Create: `web/lib/github.test.ts`
- Modify: `web/app/api/threads/route.ts`

**Interfaces:**
- Consumes: `prescreenRoot`, `isBot` (Task 1), `parseClosingIssueRefs` (Task 2).
- Produces (used by Tasks 6, 7, 10):
  - `type IssueContext = { number: number; title: string; body: string; comments: { author: string; body: string; createdAt: string }[] }`
  - `type PrContext = { prNumber: number; body: string; linkedIssues: IssueContext[] }`
  - `ReviewThread` gains `prescreen?: PrescreenReason | null`
  - `FetchResult` gains `prContexts: PrContext[]`
  - `buildThreadsForPr` becomes **exported**
  - `GET /api/threads` response gains `prContexts`

- [ ] **Step 1: Write the failing test — `web/lib/github.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { buildThreadsForPr } from "./github";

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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test:unit`
Expected: FAIL — `buildThreadsForPr` is not exported.

- [ ] **Step 3: Extend `web/lib/github.ts`**

Top of file — replace the alias re-export so eval scripts (run under tsx, Task 10) never depend on the `@/` alias, and add the new imports:

```ts
import { Octokit } from "@octokit/rest";
import { parseClosingIssueRefs } from "./issueLinks";
import { isBot, prescreenRoot, type PrescreenReason } from "./prescreen";

export { parseRepoSlug } from "./repoSlug";
```

Add the new types after `ReviewThread` and extend it (`prescreen` optional — the `/triage` fixture JSON predates it):

```ts
export type ReviewThread = {
  prNumber: number;
  prTitle: string;
  prUrl: string;
  threadId: number;
  path: string;
  diffHunk: string;
  comments: ThreadComment[];
  prescreen?: PrescreenReason | null;
};

export type IssueContext = {
  number: number;
  title: string;
  body: string;
  comments: { author: string; body: string; createdAt: string }[];
};

export type PrContext = {
  prNumber: number;
  body: string;
  linkedIssues: IssueContext[];
};
```

Extend `FetchResult`:

```ts
export type FetchResult = {
  threads: ReviewThread[];
  prContexts: PrContext[];
  prsScanned: number;
  exhausted: boolean;
};
```

Extend `ReviewCommentLike`'s user field so `prescreenRoot` sees bot type:

```ts
  user: { login?: string; avatar_url?: string; type?: string } | null;
```

Add truncation constants + helper and the PR-context fetcher (place above `buildThreadsForPr`):

```ts
const MAX_LINKED_ISSUES = 3;
const MAX_ISSUE_COMMENTS = 20;
const PR_BODY_MAX = 4000;
const ISSUE_BODY_MAX = 4000;
const ISSUE_COMMENT_MAX = 1500;

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n…[truncated]`;
}

// Follow same-repo closing keywords (Closes #N / Fixes #N) from the PR body
// into the linked issues' discussion. Public-repo review comments are terse;
// the design conversation usually lives on the issue. Any failure degrades to
// fewer linked issues — context is enrichment, never a fetch blocker.
async function fetchPrContext(
  gh: Octokit,
  owner: string,
  repo: string,
  pr: { number: number; body?: string | null },
): Promise<PrContext> {
  const body = truncate(pr.body ?? "", PR_BODY_MAX);
  const refs = parseClosingIssueRefs(pr.body).slice(0, MAX_LINKED_ISSUES);
  const linkedIssues: IssueContext[] = [];
  for (const issueNumber of refs) {
    try {
      const [{ data: issue }, { data: comments }] = await Promise.all([
        gh.rest.issues.get({ owner, repo, issue_number: issueNumber }),
        gh.rest.issues.listComments({
          owner,
          repo,
          issue_number: issueNumber,
          per_page: MAX_ISSUE_COMMENTS,
        }),
      ]);
      // issues.get resolves PR numbers too — a closing ref to another PR is
      // not design context, skip it.
      if (issue.pull_request) continue;
      linkedIssues.push({
        number: issueNumber,
        title: issue.title,
        body: truncate(issue.body ?? "", ISSUE_BODY_MAX),
        comments: comments
          .filter((c) => !isBot(c.user))
          .map((c) => ({
            author: c.user?.login ?? "unknown",
            body: truncate(c.body ?? "", ISSUE_COMMENT_MAX),
            createdAt: c.created_at,
          })),
      });
    } catch {
      // 404 (deleted/transferred) or a rate blip — skip this issue
    }
  }
  return { prNumber: pr.number, body, linkedIssues };
}
```

Export `buildThreadsForPr` and stamp the prescreen verdict inside it:

```ts
export function buildThreadsForPr(
```

and in its `threads.push({...})`:

```ts
      diffHunk: root.diff_hunk ?? "",
      prescreen: prescreenRoot(root.body, root.user),
```

In `fetchByRecentMerges`, replace the `perPr` block and return:

```ts
  const perPr = await Promise.all(
    merged.map(async (pr) => {
      const [{ data: comments }, context] = await Promise.all([
        gh.rest.pulls.listReviewComments({
          owner,
          repo,
          pull_number: pr.number,
          per_page: 100,
        }),
        fetchPrContext(gh, owner, repo, pr),
      ]);
      return { threads: buildThreadsForPr(pr, comments), context };
    }),
  );

  return {
    threads: perPr.flatMap((p) => p.threads),
    prContexts: perPr.map((p) => p.context),
    prsScanned: merged.length,
    exhausted: merged.length === 0,
  };
```

In `fetchByReviewActivity`: the early bot-page return gains `prContexts: []`; the per-PR block and return become:

```ts
  if (human.length === 0) {
    return { threads: [], prContexts: [], prsScanned: 0, exhausted: isLastPage };
  }
```

```ts
  const perPr = await Promise.all(
    topPrNumbers.map(async (prNumber) => {
      const [{ data: pr }, { data: full }] = await Promise.all([
        gh.rest.pulls.get({ owner, repo, pull_number: prNumber }),
        gh.rest.pulls.listReviewComments({
          owner,
          repo,
          pull_number: prNumber,
          per_page: 100,
        }),
      ]);
      const context = await fetchPrContext(gh, owner, repo, pr);
      return { threads: buildThreadsForPr(pr, full), context };
    }),
  );

  return {
    threads: perPr.flatMap((p) => p.threads),
    prContexts: perPr.map((p) => p.context),
    prsScanned: topPrNumbers.length,
    exhausted: isLastPage,
  };
```

- [ ] **Step 4: Pass `prContexts` through the route**

In `web/app/api/threads/route.ts`, both destructurings and the response:

```ts
    let { threads, prContexts, prsScanned, exhausted } = await fetchReviewThreads(
```

```ts
      ({ threads, prContexts, prsScanned, exhausted } = await fetchReviewThreads(
```

and in the `NextResponse.json({...})` payload, after `threadCount`:

```ts
      threadCount: threads.length,
      prContexts,
```

- [ ] **Step 5: Run tests and build**

Run: `pnpm test:unit && pnpm build`
Expected: unit tests PASS; build succeeds.

- [ ] **Step 6: Verify live enrichment**

Run: `pnpm dev` (background), then:

```bash
curl -s "http://localhost:3000/api/threads?repo=puma/puma&n=3" | \
  node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);console.log('prContexts:',j.prContexts.length,'linkedIssues:',j.prContexts.map(p=>p.linkedIssues.length),'prescreens:',j.threads.filter(t=>t.prescreen).length,'of',j.threads.length)})"
```

Expected: `prContexts:` equals PRs fetched; some threads carry a prescreen reason (bot/nit counts vary with live data — any non-crash output with the right shape passes). Stop the dev server.

- [ ] **Step 7: Commit**

```bash
git add lib/github.ts lib/github.test.ts app/api/threads/route.ts
git commit -m "Enrich thread fetches with PR bodies, linked-issue context, and prescreen flags"
```

---

### Task 4: Stratified sampling module

**Files:**
- Create: `web/lib/sample.ts`
- Create: `web/lib/sample.test.ts`

**Interfaces:**
- Produces: `sampleThreads<T extends { prNumber: number; comments: { createdAt: string }[] }>(threads: T[], cap: number): { sampled: T[]; total: number }` — deterministic. Used by Task 7 (GenerationView).

- [ ] **Step 1: Write the failing test — `web/lib/sample.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { sampleThreads } from "./sample";

function thread(prNumber: number, id: number, iso: string) {
  return { prNumber, id, comments: [{ createdAt: iso }] };
}

describe("sampleThreads", () => {
  it("returns everything under the cap", () => {
    const input = [thread(1, 1, "2026-01-01T00:00:00Z")];
    expect(sampleThreads(input, 50)).toEqual({ sampled: input, total: 1 });
  });

  it("caps the result and reports the original total", () => {
    const input = Array.from({ length: 8 }, (_, i) => thread(1, i, `2026-01-0${i + 1}T00:00:00Z`));
    const { sampled, total } = sampleThreads(input, 3);
    expect(sampled).toHaveLength(3);
    expect(total).toBe(8);
  });

  it("round-robins across PRs so one PR cannot crowd out the rest", () => {
    const input = [
      ...Array.from({ length: 10 }, (_, i) => thread(1, 100 + i, "2026-03-01T00:00:00Z")),
      thread(2, 200, "2026-02-01T00:00:00Z"),
      thread(3, 300, "2026-01-01T00:00:00Z"),
    ];
    const { sampled } = sampleThreads(input, 4);
    const prs = sampled.map((t) => t.prNumber);
    expect(new Set(prs.slice(0, 3))).toEqual(new Set([1, 2, 3]));
    expect(prs[3]).toBe(1);
  });

  it("prefers newer threads within a PR", () => {
    const input = [
      thread(1, 1, "2026-01-01T00:00:00Z"),
      thread(1, 2, "2026-06-01T00:00:00Z"),
      thread(1, 3, "2026-03-01T00:00:00Z"),
    ];
    const { sampled } = sampleThreads(input, 2);
    expect(sampled.map((t) => t.id)).toEqual([2, 3]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test:unit`
Expected: FAIL — cannot resolve `./sample`.

- [ ] **Step 3: Write `web/lib/sample.ts`**

```ts
export type Sampled<T> = { sampled: T[]; total: number };

type SampleableThread = {
  prNumber: number;
  comments: { createdAt: string }[];
};

// Stratified cap: newest PRs first, round-robin one thread per PR per round,
// newest-first within each PR — so a single mega-thread PR can't crowd
// everything else out of the prompt. Deterministic, so the UI can report
// exactly what shipped.
export function sampleThreads<T extends SampleableThread>(
  threads: T[],
  cap: number,
): Sampled<T> {
  if (threads.length <= cap) return { sampled: threads, total: threads.length };

  const lastActivity = (t: T) =>
    Math.max(0, ...t.comments.map((c) => new Date(c.createdAt).getTime()));

  const byPr = new Map<number, T[]>();
  for (const t of threads) {
    const bucket = byPr.get(t.prNumber) ?? [];
    bucket.push(t);
    byPr.set(t.prNumber, bucket);
  }
  const buckets = [...byPr.values()].map((bucket) =>
    [...bucket].sort((a, b) => lastActivity(b) - lastActivity(a)),
  );
  buckets.sort((a, b) => lastActivity(b[0]) - lastActivity(a[0]));

  const sampled: T[] = [];
  for (let round = 0; sampled.length < cap; round++) {
    let picked = false;
    for (const bucket of buckets) {
      if (round < bucket.length && sampled.length < cap) {
        sampled.push(bucket[round]);
        picked = true;
      }
    }
    if (!picked) break;
  }
  return { sampled, total: threads.length };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test:unit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/sample.ts lib/sample.test.ts
git commit -m "Add deterministic stratified sampling for generate-time thread caps"
```

---

### Task 5: Haiku pre-rank — classifier lib + `/api/classify`

**Files:**
- Create: `web/lib/classifyThreads.ts`
- Create: `web/lib/classifyThreads.test.ts`
- Create: `web/app/api/classify/route.ts`

**Interfaces:**
- Produces (used by Task 6):
  - `type HintVerdict = "likelyGood" | "likelyBad" | "unsure"`
  - `type ThreadHint = { threadId: number; verdict: HintVerdict; rationale: string }`
  - `type ClassifiableThread = { threadId: number; path: string; comments: { author: string; body: string }[] }`
  - `parseHints(raw: string, expected: ClassifiableThread[]): ThreadHint[]` (exported for tests)
  - `classifyThreads(threads: ClassifiableThread[]): Promise<ThreadHint[]>`
  - `POST /api/classify` — body `{ threads: ClassifiableThread[] }` → `{ hints: ThreadHint[] }`, always 200 for valid JSON; no API key → all `unsure`.

- [ ] **Step 1: Write the failing test — `web/lib/classifyThreads.test.ts`**

```ts
import { describe, expect, it } from "vitest";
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test:unit`
Expected: FAIL — cannot resolve `./classifyThreads`.

- [ ] **Step 3: Write `web/lib/classifyThreads.ts`**

```ts
import Anthropic from "@anthropic-ai/sdk";

export type HintVerdict = "likelyGood" | "likelyBad" | "unsure";

export type ThreadHint = {
  threadId: number;
  verdict: HintVerdict;
  rationale: string;
};

export type ClassifiableThread = {
  threadId: number;
  path: string;
  comments: { author: string; body: string }[];
};

const CLASSIFY_MODEL = "claude-haiku-4-5";
const BATCH_SIZE = 20;
const COMMENT_PREVIEW = 800;
const MAX_COMMENTS_PER_THREAD = 3;

const SYSTEM = `You pre-screen pull-request review threads for a curation tool. For each thread, judge whether it is a strong example of substantive human code-review feedback worth distilling into a team's review style guide.

- "likelyGood": substantive reasoning — explains a problem, weighs alternatives, teaches context, or reveals a team convention.
- "likelyBad": mechanical or empty — bare diff suggestions, one-liners (lgtm / done / ditto), pleasantries, off-topic chatter.
- "unsure": anything in between.

Return ONLY a JSON array, one object per input thread, in this exact shape:
[{"threadId": 123, "verdict": "likelyGood", "rationale": "one short sentence"}]`;

function unsureAll(threads: ClassifiableThread[], rationale: string): ThreadHint[] {
  return threads.map((t) => ({ threadId: t.threadId, verdict: "unsure" as const, rationale }));
}

// Exported for tests. Tolerates fenced output and partial coverage; anything
// missing or malformed degrades to "unsure" — hints must never block triage.
export function parseHints(raw: string, expected: ClassifiableThread[]): ThreadHint[] {
  const stripped = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    return unsureAll(expected, "classifier returned unparseable output");
  }
  const byId = new Map<number, ThreadHint>();
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) continue;
      const { threadId, verdict, rationale } = item as Record<string, unknown>;
      if (typeof threadId !== "number") continue;
      if (verdict !== "likelyGood" && verdict !== "likelyBad" && verdict !== "unsure") continue;
      byId.set(threadId, {
        threadId,
        verdict,
        rationale: typeof rationale === "string" ? rationale : "",
      });
    }
  }
  return expected.map(
    (t) =>
      byId.get(t.threadId) ?? {
        threadId: t.threadId,
        verdict: "unsure" as const,
        rationale: "no verdict returned",
      },
  );
}

function formatBatch(threads: ClassifiableThread[]): string {
  return threads
    .map((t) => {
      const comments = t.comments
        .slice(0, MAX_COMMENTS_PER_THREAD)
        .map((c) => `${c.author}: ${c.body.slice(0, COMMENT_PREVIEW)}`)
        .join("\n");
      return `threadId ${t.threadId} (${t.path}):\n${comments}`;
    })
    .join("\n\n");
}

let cached: Anthropic | null = null;
function client(): Anthropic {
  if (cached) return cached;
  cached = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return cached;
}

export async function classifyThreads(threads: ClassifiableThread[]): Promise<ThreadHint[]> {
  const hints: ThreadHint[] = [];
  for (let i = 0; i < threads.length; i += BATCH_SIZE) {
    const batch = threads.slice(i, i + BATCH_SIZE);
    try {
      const res = await client().messages.create({
        model: CLASSIFY_MODEL,
        max_tokens: 2000,
        system: SYSTEM,
        messages: [{ role: "user", content: formatBatch(batch) }],
      });
      const text = res.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
      hints.push(...parseHints(text, batch));
    } catch {
      hints.push(...unsureAll(batch, "classifier unavailable"));
    }
  }
  return hints;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test:unit`
Expected: PASS.

- [ ] **Step 5: Write `web/app/api/classify/route.ts`**

```ts
import { NextRequest, NextResponse } from "next/server";
import { classifyThreads, type ClassifiableThread } from "@/lib/classifyThreads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_THREADS = 100;

type ClassifyBody = { threads: ClassifiableThread[] };

export async function POST(req: NextRequest) {
  let body: ClassifyBody;
  try {
    body = (await req.json()) as ClassifyBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const threads = (body.threads ?? []).slice(0, MAX_THREADS);
  if (threads.length === 0) return NextResponse.json({ hints: [] });
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({
      hints: threads.map((t) => ({
        threadId: t.threadId,
        verdict: "unsure",
        rationale: "classifier not configured",
      })),
    });
  }
  const hints = await classifyThreads(threads);
  return NextResponse.json({ hints });
}
```

- [ ] **Step 6: Verify the endpoint live**

Run: `pnpm build`, then `pnpm dev` (background), then:

```bash
curl -s -X POST http://localhost:3000/api/classify \
  -H 'content-type: application/json' \
  -d '{"threads":[{"threadId":1,"path":"a.rb","comments":[{"author":"x","body":"lgtm"}]},{"threadId":2,"path":"b.rb","comments":[{"author":"y","body":"This mutex is released before the queue drains, so a racing worker can pick up a stale socket. Hold it until after close."}]}]}'
```

Expected: JSON with two hints; thread 1 `likelyBad`, thread 2 `likelyGood` (exact verdicts are model-dependent — the shape and non-`unsure` verdicts are what's being verified, given the key is configured). Stop the dev server.

- [ ] **Step 7: Commit**

```bash
git add lib/classifyThreads.ts lib/classifyThreads.test.ts app/api/classify/route.ts
git commit -m "Add Haiku thread pre-ranking behind a batch /api/classify endpoint"
```

---

### Task 6: Client wiring — auto-skip, hint markers, cache v3

**Files:**
- Modify: `web/lib/triageCache.ts`
- Modify: `web/components/TriageView.tsx`
- Modify: `web/components/LandingExperience.tsx`

**Interfaces:**
- Consumes: `ThreadHint`, `HintVerdict` (Task 5); `PrContext`, `prescreen` field, route `prContexts` (Task 3).
- Produces (used by Tasks 7–8):
  - `Verdict` becomes `"good" | "bad" | "auto-bad"`; the `triage:{repo}` localStorage map may now contain `"auto-bad"`.
  - `TriageView` props gain `hints?: Record<string, ThreadHint>`; `onGenerate` becomes `(good: ReviewThread[], bad: ReviewThread[]) => void` (bad = human-marked only, never auto-bad).
  - `TriageState` gains `hints: Record<string, ThreadHint>` and `prContexts: PrContext[]`; the `generating` phase gains `bad: ReviewThread[]`.
  - `CachedQueue` gains `hints` + `prContexts`; `CACHE_VERSION = 3`.

- [ ] **Step 1: Bump the cache envelope — `web/lib/triageCache.ts`**

```ts
import type { PrContext, ReviewThread, SortStrategy } from "@/lib/github";
import type { ThreadHint } from "@/lib/classifyThreads";

const CACHE_PREFIX = "triage-cache:";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const CACHE_VERSION = 3;

export type CachedQueue = {
  threads: ReviewThread[];
  prsFetched: number;
  commentPage: number;
  sort: SortStrategy;
  exhausted: boolean;
  hints: Record<string, ThreadHint>;
  prContexts: PrContext[];
};
```

and extend the object literal in `readCache`:

```ts
    return {
      threads: parsed.threads,
      prsFetched: parsed.prsFetched,
      commentPage: parsed.commentPage,
      sort: parsed.sort,
      exhausted: parsed.exhausted,
      hints: parsed.hints ?? {},
      prContexts: parsed.prContexts ?? [],
    };
```

(`writeCache` spreads the queue — no change needed there.)

- [ ] **Step 2: TriageView — verdict type, auto-skip, audit counter, markers**

In `web/components/TriageView.tsx`:

Type + prop changes:

```ts
import type { ThreadHint } from "@/lib/classifyThreads";

type Verdict = "good" | "bad" | "auto-bad";
```

```ts
type Props = {
  threads: ReviewThread[];
  storageKey: string;
  repoLabel?: string;
  sort?: SortStrategy;
  hints?: Record<string, ThreadHint>;
  isLoadingMore?: boolean;
  exhausted?: boolean;
  onPrefetch?: () => void;
  onBack?: () => void;
  onGenerate?: (good: ReviewThread[], bad: ReviewThread[]) => void;
  onAllClassified?: (good: ReviewThread[]) => void;
};
```

Add `hints` to the destructured props. After the `classifications` state, add the auto-skip machinery:

```ts
  // Threads the user explicitly pulled back from auto-skip this session —
  // the auto-classify effect must not immediately re-flag them.
  const releasedRef = useRef<Set<string>>(new Set());

  // Auto-classify mechanical noise (regex prescreen) and model-flagged noise
  // (likelyBad hints) as "auto-bad" so keystrokes go to the meaty threads.
  // Reversible via the "review" affordance in the counter bar.
  useEffect(() => {
    if (!hydrated) return;
    const updates: Classifications = {};
    for (const t of threads) {
      const id = String(t.threadId);
      if (classifications[id] !== undefined) continue;
      if (releasedRef.current.has(id)) continue;
      if (t.prescreen != null || hints?.[id]?.verdict === "likelyBad") {
        updates[id] = "auto-bad";
      }
    }
    if (Object.keys(updates).length > 0) {
      setClassifications((prev) => ({ ...prev, ...updates }));
    }
  }, [threads, hints, hydrated, classifications]);

  function requeueAuto() {
    setClassifications((prev) => {
      const next: Classifications = {};
      for (const [id, v] of Object.entries(prev)) {
        if (v === "auto-bad") releasedRef.current.add(id);
        else next[id] = v;
      }
      return next;
    });
  }
```

`useRef` is not currently imported — extend the react import to `import { useCallback, useEffect, useMemo, useRef, useState } from "react";`.

Extend `counts` with the audit counter (`bad` stays human-only):

```ts
  const counts = useMemo(() => {
    let good = 0;
    let bad = 0;
    let auto = 0;
    for (const t of threads) {
      const v = classifications[String(t.threadId)];
      if (v === "good") good++;
      else if (v === "bad") bad++;
      else if (v === "auto-bad") auto++;
    }
    return { good, bad, auto, remaining: Math.max(0, threads.length - cursor) };
  }, [classifications, cursor, threads]);
```

Add a shared collector and use it at both `onGenerate` call sites (Counters closure and AllDone):

```ts
  const collect = useCallback(() => {
    const good: ReviewThread[] = [];
    const bad: ReviewThread[] = [];
    for (const t of threads) {
      const v = classifications[String(t.threadId)];
      if (v === "good") good.push(t);
      else if (v === "bad") bad.push(t);
    }
    return { good, bad };
  }, [threads, classifications]);
```

Both call sites become:

```ts
            ? () => {
                const { good, bad } = collect();
                onGenerate(good, bad);
              }
```

(The `onAllClassified` effect keeps its existing good-only filter.)

Pass the audit counter into `Counters` (`auto={counts.auto}` and `onRequeueAuto={requeueAuto}`), add both to its props type, and render after the `bad` span:

```tsx
          {auto > 0 ? (
            <span>
              <span className="text-zinc-500">auto</span> {auto}
              <button
                type="button"
                onClick={onRequeueAuto}
                title="Put auto-skipped cards back in the queue"
                className="ml-1 cursor-pointer text-zinc-500 underline-offset-2 hover:underline"
              >
                review
              </button>
            </span>
          ) : null}
```

Pass the current card's hint into `TriageCard`:

```tsx
              <TriageCard thread={current} hint={hints?.[String(current.threadId)]} />
```

```tsx
function TriageCard({ thread, hint }: { thread: ReviewThread; hint?: ThreadHint }) {
```

and inside the card `<header>`, after the `<p>` with `thread.path`:

```tsx
        {hint?.verdict === "likelyGood" ? (
          <span
            title={hint.rationale}
            className="mt-2 inline-flex w-fit items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
          >
            ✓ model agrees
          </span>
        ) : null}
```

- [ ] **Step 3: LandingExperience — hints state, classify calls, batch ordering**

In `web/components/LandingExperience.tsx`:

Imports and state shape:

```ts
import type { PrContext, ReviewThread, SortStrategy } from "@/lib/github";
import type { ThreadHint } from "@/lib/classifyThreads";
```

```ts
type TriageState = {
  owner: string;
  repo: string;
  threads: ReviewThread[];
  prsFetched: number;
  commentPage: number;
  isLoadingMore: boolean;
  exhausted: boolean;
  sort: SortStrategy;
  hints: Record<string, ThreadHint>;
  prContexts: PrContext[];
};
```

`Phase`'s generating arm gains `bad`:

```ts
  | {
      kind: "generating";
      state: TriageState;
      good: ReviewThread[];
      bad: ReviewThread[];
    }
```

`ApiResponse` gains `prContexts?: PrContext[];`.

Add a module-level helper above the component:

```ts
// Hint fetching is best-effort: any failure returns an empty map and triage
// proceeds unhinted. Never throws.
async function fetchHints(threads: ReviewThread[]): Promise<Record<string, ThreadHint>> {
  try {
    const res = await fetch("/api/classify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threads: threads.map((t) => ({
          threadId: t.threadId,
          path: t.path,
          comments: t.comments.map((c) => ({ author: c.author, body: c.body })),
        })),
      }),
    });
    if (!res.ok) return {};
    const data = (await res.json()) as { hints?: ThreadHint[] };
    return Object.fromEntries((data.hints ?? []).map((h) => [String(h.threadId), h]));
  } catch {
    return {};
  }
}
```

In `submit`, extend the constructed state and kick off hinting for the initial batch (which renders immediately — markers/auto-skip land async; the batch is never reordered under the user):

```ts
        const state: TriageState = {
          owner: data.owner ?? "",
          repo: data.repo ?? "",
          threads: data.threads,
          prsFetched: data.prsScanned ?? INITIAL_BATCH,
          commentPage: data.commentPage ?? 1,
          isLoadingMore: false,
          exhausted: data.exhausted ?? false,
          sort: data.sort ?? "updated",
          hints: {},
          prContexts: data.prContexts ?? [],
        };
        stateRef.current = state;
        setPhase({ kind: "triaging", state });
        void fetchHints(state.threads).then((hints) => {
          if (Object.keys(hints).length === 0) return;
          setTriageState((prev) => ({ ...prev, hints: { ...prev.hints, ...hints } }));
        });
```

In the cached-restore effect, extend the state literal:

```ts
          hints: cached.hints,
          prContexts: cached.prContexts,
```

In the cache-persist effect, extend the `writeCache` payload:

```ts
      hints: state.hints,
      prContexts: state.prContexts,
```

In `loadMore`, after computing `fresh`, await hints for the not-yet-visible batch and order it likelyGood-first before appending (prefetch lookahead absorbs the added latency; already-visible threads are never reordered):

```ts
      const incoming = data.threads ?? [];
      const scanned = data.prsScanned ?? batchSize;
      const serverExhausted = data.exhausted ?? false;
      const seenIds = new Set((stateRef.current?.threads ?? []).map((t) => t.threadId));
      const fresh = incoming.filter((t) => !seenIds.has(t.threadId));
      const hintMap = await fetchHints(fresh);
      const rank = (t: ReviewThread) => {
        if (t.prescreen) return 3;
        const v = hintMap[String(t.threadId)]?.verdict;
        return v === "likelyGood" ? 0 : v === "likelyBad" ? 2 : 1;
      };
      const ordered = [...fresh].sort((a, b) => rank(a) - rank(b));
      const incomingContexts = data.prContexts ?? [];
      setTriageState((prev) => {
        const seen = new Set(prev.threads.map((t) => t.threadId));
        const deduped = ordered.filter((t) => !seen.has(t.threadId));
        const knownPrs = new Set(prev.prContexts.map((p) => p.prNumber));
        return {
          ...prev,
          threads: [...prev.threads, ...deduped],
          prsFetched: prev.prsFetched + scanned,
          commentPage: nextCommentPage,
          isLoadingMore: false,
          exhausted: serverExhausted,
          hints: { ...prev.hints, ...hintMap },
          prContexts: [
            ...prev.prContexts,
            ...incomingContexts.filter((p) => !knownPrs.has(p.prNumber)),
          ],
        };
      });
```

Finally, wire the new props where `TriageView` is rendered:

```tsx
        hints={phase.state.hints}
        onGenerate={(good, bad) =>
          setPhase({ kind: "generating", state: phase.state, good, bad })
        }
```

(`GenerationView` still receives only `goodThreads={phase.good}` — Task 7 forwards `bad` and `prContexts`.)

- [ ] **Step 4: Build and unit tests**

Run: `pnpm test:unit && pnpm build`
Expected: PASS / build succeeds.

- [ ] **Step 5: Run the e2e suite**

Run: `pnpm test:e2e`
Expected: PASS. Auto-skip shrinks the queue (bot/nit threads no longer reach the user), but the prefetch loop pulls more batches until ≥10 good is reachable. If a cohort can't reach 10 good, investigate whether auto-skip flagged genuinely-substantive fixtures before touching the test.

- [ ] **Step 6: Manual smoke**

Run `pnpm dev`, open `http://localhost:3000/r/puma/puma`, and confirm: an `auto N · review` counter appears once flagged threads exist; clicking `review` re-queues them; some cards show the `✓ model agrees` chip (requires `ANTHROPIC_API_KEY`). Stop the server.

- [ ] **Step 7: Commit**

```bash
git add lib/triageCache.ts components/TriageView.tsx components/LandingExperience.tsx
git commit -m "Auto-skip prescreened and model-flagged threads with a reversible audit counter"
```

---

### Task 7: Distillation rebuild — reviewer instructions, anti-rules, truncation guard

**Files:**
- Modify: `web/lib/streamError.ts`
- Modify: `web/lib/claude.ts` (full rewrite below)
- Modify: `web/app/api/generate/route.ts`
- Modify: `web/components/GenerationView.tsx`
- Modify: `web/components/LandingExperience.tsx` (pass new GenerationView props)

**Interfaces:**
- Consumes: `sampleThreads` (Task 4), `PrContext` (Task 3), `bad` in the generating phase (Task 6).
- Produces (used by Tasks 8, 11):
  - `STREAM_TRUNCATED_MARKER` in `web/lib/streamError.ts`
  - `streamSteeringDoc(input: SteeringDocInput): AsyncGenerator<string>` where `SteeringDocInput = { good: GoodThreadInput[]; bad: GoodThreadInput[]; prContexts: PrContext[]; repoLabel?: string }`
  - `POST /api/generate` body becomes `{ threads, badThreads?, prContexts?, repoLabel? }` with caps 60/20/40 (413-style 400 on violation)
  - `GenerationView` props: `{ goodThreads, badThreads, prContexts, repoLabel, onBack, onHome }`

- [ ] **Step 1: Add the truncation marker — `web/lib/streamError.ts`**

Append:

```ts
// Emitted as the FINAL chunk when generation stopped at the max_tokens cap.
// The client strips it, flips the pill to "truncated", and excludes it from
// the download. Shared for the same no-drift reason as STREAM_ERROR_MARKER.
export const STREAM_TRUNCATED_MARKER = "\n\n---\nTRUNCATED";
```

- [ ] **Step 2: Rewrite `web/lib/claude.ts`**

Replace the entire file:

```ts
import Anthropic from "@anthropic-ai/sdk";
import type { PrContext, ReviewThread } from "@/lib/github";
import { STREAM_TRUNCATED_MARKER } from "@/lib/streamError";

let cached: Anthropic | null = null;

function client(): Anthropic {
  if (cached) return cached;
  cached = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return cached;
}

const SYSTEM_PROMPT = `You distill a team's real pull-request review threads into a steering document that an AI code reviewer loads as operating instructions when reviewing new pull requests in the same repository.

You will receive:
- GOOD threads: review threads the team marked as exemplary. Each has PR title/number, file path, the diff hunk the comment anchored to, and the full comment thread.
- BAD threads (may be absent): a sample the team explicitly marked as NOT worth emulating.
- PR context (may be absent): PR descriptions and linked-issue discussions for the PRs the good threads came from.

Produce a markdown document with exactly this structure:

# Code Review Steering Doc

## Review rules
The core section: 10-20 rules distilled from the GOOD threads, grouped under "### Platform" (language/framework/tooling conventions), "### Domain" (product philosophy and design judgment — weight linked-issue discussion here), and "### Educator" (how the team teaches and explains). Each rule:
- **When:** a concrete trigger — the kind of file, pattern, or change shape that activates this rule. Never vague ("when appropriate").
- **Check:** what to verify or push back on, phrased as an imperative instruction to the reviewer.
- **Example:** a short verbatim excerpt from an input thread as a > blockquote, citing author and a linked PR number.

## Don't flag
Anti-rules: what this team deliberately does NOT comment on, drawn from the BAD threads and from patterns conspicuously absent in the GOOD set. Bullet list of "Don't flag ..." imperatives; cite a BAD-thread excerpt where one is illustrative.

## Voice
3-5 short verbatim excerpts (author + linked PR number) that capture how this team delivers feedback — tone, directness, how pushback is phrased. Then 2-3 bullets instructing the reviewer how to match that voice.

Constraints:
- Quote authors verbatim; never invent or paraphrase-as-quote feedback.
- Every rule must trace to actual input threads. If a section has no signal, write one sentence acknowledging the gap instead of padding.
- Direct, concrete language. No filler ("it's important to", "make sure to").
- Output ONLY the markdown document, starting with "# Code Review Steering Doc".`;

export type GoodThreadInput = Pick<
  ReviewThread,
  "prNumber" | "prTitle" | "prUrl" | "path" | "diffHunk" | "comments"
>;

export type SteeringDocInput = {
  good: GoodThreadInput[];
  bad: GoodThreadInput[];
  prContexts: PrContext[];
  repoLabel?: string;
};

function formatThread(t: GoodThreadInput, i: number): string {
  const commentsBlock = t.comments
    .map(
      (c) =>
        `  - ${c.author} (${new Date(c.createdAt).toISOString().slice(0, 10)}): ${c.body.trim()}`,
    )
    .join("\n");
  return [
    `### Thread ${i + 1} — PR #${t.prNumber}: ${t.prTitle}`,
    `Link: ${t.prUrl}`,
    `File: ${t.path}`,
    "Diff hunk:",
    "```diff",
    t.diffHunk,
    "```",
    "Comments:",
    commentsBlock,
  ].join("\n");
}

function formatPrContext(ctx: PrContext): string {
  const issues = ctx.linkedIssues
    .map((issue) => {
      const comments = issue.comments
        .map((c) => `    - ${c.author}: ${c.body}`)
        .join("\n");
      return [
        `  Linked issue #${issue.number}: ${issue.title}`,
        `  ${issue.body}`,
        comments ? `  Issue discussion:\n${comments}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");
  return [
    `### PR #${ctx.prNumber} description`,
    ctx.body || "(no description)",
    issues,
  ]
    .filter(Boolean)
    .join("\n");
}

function formatUserMessage(input: SteeringDocInput): string {
  const { good, bad, prContexts, repoLabel } = input;
  const header = repoLabel
    ? `These review threads are from ${repoLabel}.\n`
    : "";

  const goodPrNumbers = new Set(good.map((t) => t.prNumber));
  const relevantContexts = prContexts.filter((c) => goodPrNumbers.has(c.prNumber));

  const sections = [header];
  if (relevantContexts.length > 0) {
    sections.push(
      "## PR context (descriptions and linked-issue discussions)\n\n" +
        relevantContexts.map(formatPrContext).join("\n\n"),
    );
  }
  sections.push(
    "## GOOD threads (marked exemplary by the team)\n\n" +
      good.map(formatThread).join("\n\n"),
  );
  if (bad.length > 0) {
    sections.push(
      "## BAD threads (the team considers these NOT worth emulating)\n\n" +
        bad.map(formatThread).join("\n\n"),
    );
  }
  return sections.join("\n\n");
}

export async function* streamSteeringDoc(
  input: SteeringDocInput,
): AsyncGenerator<string> {
  const userMessage = formatUserMessage(input);

  // Deliberately no prompt caching. The system prompt alone is under Sonnet's
  // 2048-token cacheable minimum, and each generation's thread payload is
  // unique — a breakpoint would pay the 25% cache-write premium on every
  // distinct good set, with reads only on a byte-identical regeneration
  // within the 5-minute TTL. Net loss in the expected (one-shot) case.
  const stream = client().messages.stream({
    model: "claude-sonnet-4-6",
    // Deliberate cap, not a model limit (the model supports 128K output).
    // Truncation is surfaced in-band via STREAM_TRUNCATED_MARKER below.
    max_tokens: 16384,
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: userMessage }],
  });

  for await (const event of stream) {
    if (
      event.type === "content_block_delta" &&
      event.delta.type === "text_delta"
    ) {
      yield event.delta.text;
    }
  }

  const final = await stream.finalMessage();
  if (final.stop_reason === "max_tokens") {
    yield STREAM_TRUNCATED_MARKER;
  }
}
```

- [ ] **Step 3: Update `web/app/api/generate/route.ts`**

Replace the body type, validation, and the `streamSteeringDoc` call:

```ts
type GenerateBody = {
  threads: GoodThreadInput[];
  badThreads?: GoodThreadInput[];
  prContexts?: PrContext[];
  repoLabel?: string;
};

const MAX_GOOD = 60;
const MAX_BAD = 20;
const MAX_CONTEXTS = 40;
```

(add `import type { PrContext } from "@/lib/github";`), then after the existing empty-threads check:

```ts
  if (
    body.threads.length > MAX_GOOD ||
    (body.badThreads?.length ?? 0) > MAX_BAD ||
    (body.prContexts?.length ?? 0) > MAX_CONTEXTS
  ) {
    return NextResponse.json(
      { error: `Payload too large — sample client-side (max ${MAX_GOOD} good / ${MAX_BAD} bad threads).` },
      { status: 400 },
    );
  }
```

and in the stream loop:

```ts
        for await (const chunk of streamSteeringDoc({
          good: body.threads,
          bad: body.badThreads ?? [],
          prContexts: body.prContexts ?? [],
          repoLabel: body.repoLabel,
        })) {
```

- [ ] **Step 4: Update `web/components/GenerationView.tsx`**

Props, sampling, POST body, truncation handling, sampled note:

```ts
import { STREAM_ERROR_MARKER, STREAM_TRUNCATED_MARKER } from "@/lib/streamError";
import { sampleThreads } from "@/lib/sample";
import type { PrContext, ReviewThread } from "@/lib/github";
import { useEffect, useMemo, useRef, useState } from "react";

type Props = {
  goodThreads: ReviewThread[];
  badThreads: ReviewThread[];
  prContexts: PrContext[];
  repoLabel: string;
  onBack: () => void;
  onHome: () => void;
};

const GENERATION_MODEL = "claude-sonnet-4-6";
const GOOD_CAP = 50;
const BAD_CAP = 15;
```

Inside the component:

```ts
  const [status, setStatus] = useState<"streaming" | "done" | "truncated" | "error">(
    "streaming",
  );
  const goodSample = useMemo(() => sampleThreads(goodThreads, GOOD_CAP), [goodThreads]);
  const badSample = useMemo(() => sampleThreads(badThreads, BAD_CAP), [badThreads]);
```

The POST body (inside the effect) becomes:

```ts
          body: JSON.stringify({
            threads: goodSample.sampled.map((t) => ({
              prNumber: t.prNumber,
              prTitle: t.prTitle,
              prUrl: t.prUrl,
              path: t.path,
              diffHunk: t.diffHunk,
              comments: t.comments,
            })),
            badThreads: badSample.sampled.map((t) => ({
              prNumber: t.prNumber,
              prTitle: t.prTitle,
              prUrl: t.prUrl,
              path: t.path,
              diffHunk: t.diffHunk,
              comments: t.comments,
            })),
            prContexts: prContexts.filter((c) =>
              goodSample.sampled.some((t) => t.prNumber === c.prNumber),
            ),
            repoLabel,
          }),
```

with effect deps `[goodSample, badSample, prContexts, repoLabel]`. The post-stream marker handling becomes (error takes precedence over truncation):

```ts
        const errIdx = full.indexOf(STREAM_ERROR_MARKER);
        if (errIdx !== -1) {
          setOutput(full.slice(0, errIdx));
          setError(full.slice(errIdx + STREAM_ERROR_MARKER.length).trim());
          setStatus("error");
        } else if (full.endsWith(STREAM_TRUNCATED_MARKER)) {
          setOutput(full.slice(0, -STREAM_TRUNCATED_MARKER.length));
          setStatus("truncated");
        } else {
          setStatus("done");
        }
```

`download()` builds from `output` (already marker-free after the slice above) — change its frontmatter call to pass the samples:

```ts
    const frontmatter = buildFrontmatter({ repoLabel, goodSample, badSample });
```

```ts
function buildFrontmatter({
  repoLabel,
  goodSample,
  badSample,
}: {
  repoLabel: string;
  goodSample: { sampled: ReviewThread[]; total: number };
  badSample: { sampled: ReviewThread[]; total: number };
}): string {
  const threads = goodSample.sampled;
  const prsCovered = new Set(threads.map((t) => t.prNumber)).size;
  const distinctAuthors = new Set(
    threads.flatMap((t) => t.comments.map((c) => c.author)),
  ).size;
  return [
    "---",
    `source_repo: ${repoLabel}`,
    `generated_at: ${new Date().toISOString()}`,
    `model: ${GENERATION_MODEL}`,
    `good_sample: ${threads.length} of ${goodSample.total}`,
    `bad_sample: ${badSample.sampled.length} of ${badSample.total}`,
    `prs_covered: ${prsCovered}`,
    `distinct_authors: ${distinctAuthors}`,
    "---",
    "",
    "",
  ].join("\n");
}
```

`StatusPill` gains the amber state (update its prop type to include `"truncated"`):

```tsx
  if (status === "truncated")
    return (
      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
        truncated
      </span>
    );
```

Sampled note — inside `<main>`, directly above the `<article>` (wrap both in a `<div className="w-full max-w-3xl">` and drop `w-full max-w-3xl` from the article):

```tsx
          {goodSample.total > goodSample.sampled.length ? (
            <p className="mb-2 text-sm text-zinc-600 dark:text-zinc-400">
              Sampled {goodSample.sampled.length} of {goodSample.total} good
              threads{badSample.total > 0
                ? ` (and ${badSample.sampled.length} of ${badSample.total} bad)`
                : ""} — stratified by PR, newest first.
            </p>
          ) : null}
```

- [ ] **Step 5: Forward the new props from `LandingExperience`**

```tsx
      <GenerationView
        goodThreads={phase.good}
        badThreads={phase.bad}
        prContexts={phase.state.prContexts}
        repoLabel={`${phase.state.owner}/${phase.state.repo}`}
```

- [ ] **Step 6: Build, unit, e2e**

Run: `pnpm test:unit && pnpm build && pnpm test:e2e`
Expected: all pass. The e2e's differing-output assertion still holds (inputs differ per cohort).

- [ ] **Step 7: Manual generation smoke**

Run `pnpm dev`, triage `puma/puma` to ≥10 good (use J on real cards), generate, and confirm: doc has `## Review rules` / `## Don't flag` / `## Voice` sections, quotes are verbatim with PR links, and the download's frontmatter shows `good_sample`/`bad_sample`. Stop the server.

- [ ] **Step 8: Commit**

```bash
git add lib/streamError.ts lib/claude.ts app/api/generate/route.ts components/GenerationView.tsx components/LandingExperience.tsx
git commit -m "Rebuild distillation as reviewer instructions with anti-rules, sampling caps, and a truncation guard"
```

---

### Task 8: Eval export bundle

**Files:**
- Modify: `web/components/GenerationView.tsx`

**Interfaces:**
- Consumes: `goodThreads`, `badThreads`, `output` (Task 7).
- Produces: a downloaded `prsonas-export-{owner}-{repo}.json` matching `ExportBundle` (Task 9's type): `{ version: 1, repo, generatedAt, model, doc, trainedPrNumbers, goodThreads, badThreads }`. `trainedPrNumbers` is the union of ALL good+bad PR numbers (everything the human saw influences curation — holdout must exclude it all).

- [ ] **Step 1: Add the export function and button**

In `GenerationView`, next to `download()`:

```ts
  function exportBundle() {
    const trainedPrNumbers = [
      ...new Set([...goodThreads, ...badThreads].map((t) => t.prNumber)),
    ].sort((a, b) => a - b);
    const bundle = {
      version: 1,
      repo: repoLabel,
      generatedAt: new Date().toISOString(),
      model: GENERATION_MODEL,
      doc: output,
      trainedPrNumbers,
      goodThreads,
      badThreads,
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `prsonas-export-${repoLabel.replace("/", "-")}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
```

Add a secondary button beside the desktop "Download .md" button (disabled while streaming — the doc must be final):

```tsx
            <button
              type="button"
              onClick={exportBundle}
              disabled={status === "streaming" || !output}
              title="Everything the eval harness needs: doc, curated threads, trained PR list"
              className="hidden cursor-pointer rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900 sm:inline-block"
            >
              Export eval bundle
            </button>
```

- [ ] **Step 2: Verify**

Run: `pnpm build`, then `pnpm dev`: generate a doc, click "Export eval bundle", open the JSON, confirm `trainedPrNumbers` covers both good and bad PRs and `doc` matches the rendered output. Stop the server.

- [ ] **Step 3: Commit**

```bash
git add components/GenerationView.tsx
git commit -m "Export a curated-set eval bundle from the generation view"
```

---

### Task 9: Eval shared module + score math

**Files:**
- Create: `web/eval/shared.ts`
- Create: `web/eval/score.ts`
- Create: `web/eval/score.test.ts`

**Interfaces:**
- Produces (used by Tasks 10–13):
  - Types: `ExportBundle`, `HoldoutThread`, `HoldoutPr`, `EvalManifest`, `Finding`, `ReviewJudgment`, `Judgment` (exact shapes below)
  - Helpers: `getArg(name, fallback?)`, `octokit()`, `anthropic()`, `readJson<T>(file)`, `writeJson(file, value)`, `extractText(msg)`, `stripJsonFences(raw)`
  - `scoreRun(manifest: EvalManifest, judgments: Judgment[]): KindScore[]`

- [ ] **Step 1: Write `web/eval/shared.ts`**

```ts
import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { Octokit } from "@octokit/rest";

export type ExportBundle = {
  version: 1;
  repo: string;
  generatedAt: string;
  model: string;
  doc: string;
  trainedPrNumbers: number[];
  goodThreads: unknown[];
  badThreads: unknown[];
};

export type HoldoutThread = {
  threadId: number;
  path: string;
  rootAuthor: string;
  rootBody: string;
  replyCount: number;
};

export type HoldoutPr = {
  prNumber: number;
  title: string;
  url: string;
  humanThreads: HoldoutThread[];
};

export type EvalManifest = {
  version: 1;
  repo: string;
  createdAt: string;
  exportPath: string;
  trainedPrNumbers: number[];
  holdout: HoldoutPr[];
};

export type Finding = {
  summary: string;
  matchedThreadId: number | null;
  unmatchedValidity: "valid" | "noise" | null;
  rationale: string;
};

export type ReviewJudgment = { kind: "baseline" | "steered"; findings: Finding[] };

export type Judgment = { prNumber: number; reviews: ReviewJudgment[] };

export function getArg(name: string, fallback?: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx !== -1 && process.argv[idx + 1] !== undefined) return process.argv[idx + 1];
  if (fallback !== undefined) return fallback;
  console.error(`Missing required argument: --${name}`);
  process.exit(1);
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`${name} is not set — put it in web/.env.local (scripts load it via --env-file-if-exists).`);
    process.exit(1);
  }
  return value;
}

export function octokit(): Octokit {
  requireEnv("GITHUB_TOKEN");
  return new Octokit({ auth: process.env.GITHUB_TOKEN, userAgent: "prsonas-eval" });
}

export function anthropic(): Anthropic {
  requireEnv("ANTHROPIC_API_KEY");
  return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
}

export function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

export function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

export function extractText(msg: Anthropic.Message): string {
  return msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
}

export function stripJsonFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
}
```

- [ ] **Step 2: Write the failing test — `web/eval/score.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { scoreRun } from "./score";
import type { EvalManifest, Judgment } from "./shared";

const manifest: EvalManifest = {
  version: 1,
  repo: "o/r",
  createdAt: "2026-07-17T00:00:00Z",
  exportPath: "x.json",
  trainedPrNumbers: [],
  holdout: [
    {
      prNumber: 10,
      title: "t",
      url: "u",
      humanThreads: [
        { threadId: 1, path: "a", rootAuthor: "x", rootBody: "b", replyCount: 0 },
        { threadId: 2, path: "b", rootAuthor: "y", rootBody: "b", replyCount: 1 },
      ],
    },
  ],
};

const judgments: Judgment[] = [
  {
    prNumber: 10,
    reviews: [
      {
        kind: "baseline",
        findings: [
          { summary: "s1", matchedThreadId: 1, unmatchedValidity: null, rationale: "" },
          { summary: "s2", matchedThreadId: null, unmatchedValidity: "noise", rationale: "" },
        ],
      },
      {
        kind: "steered",
        findings: [
          { summary: "s3", matchedThreadId: 1, unmatchedValidity: null, rationale: "" },
          { summary: "s4", matchedThreadId: 2, unmatchedValidity: null, rationale: "" },
          { summary: "s5", matchedThreadId: null, unmatchedValidity: "valid", rationale: "" },
        ],
      },
    ],
  },
];

describe("scoreRun", () => {
  it("computes coverage and noise per kind", () => {
    const [baseline, steered] = scoreRun(manifest, judgments);
    expect(baseline).toMatchObject({
      kind: "baseline",
      humanThreads: 2,
      coveredThreads: 1,
      coveragePct: 50,
      findings: 2,
      noiseFindings: 1,
      noisePct: 50,
    });
    expect(steered).toMatchObject({
      kind: "steered",
      coveredThreads: 2,
      coveragePct: 100,
      findings: 3,
      noiseFindings: 0,
      validUnmatched: 1,
      noisePct: 0,
    });
  });
  it("handles missing judgments without dividing by zero", () => {
    const [baseline] = scoreRun(manifest, []);
    expect(baseline.coveragePct).toBe(0);
    expect(baseline.noisePct).toBe(0);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm test:unit`
Expected: FAIL — cannot resolve `./score`.

- [ ] **Step 4: Write `web/eval/score.ts`**

```ts
import type { EvalManifest, Judgment } from "./shared";

export type KindScore = {
  kind: "baseline" | "steered";
  humanThreads: number;
  coveredThreads: number;
  coveragePct: number;
  findings: number;
  noiseFindings: number;
  validUnmatched: number;
  noisePct: number;
};

function pct(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : Math.round((numerator / denominator) * 1000) / 10;
}

export function scoreRun(manifest: EvalManifest, judgments: Judgment[]): KindScore[] {
  return (["baseline", "steered"] as const).map((kind) => {
    let humanThreads = 0;
    let covered = 0;
    let findings = 0;
    let noise = 0;
    let validUnmatched = 0;
    for (const pr of manifest.holdout) {
      humanThreads += pr.humanThreads.length;
      const review = judgments
        .find((j) => j.prNumber === pr.prNumber)
        ?.reviews.find((r) => r.kind === kind);
      if (!review) continue;
      const matched = new Set(
        review.findings
          .map((f) => f.matchedThreadId)
          .filter((id): id is number => id !== null),
      );
      covered += [...matched].filter((id) =>
        pr.humanThreads.some((t) => t.threadId === id),
      ).length;
      findings += review.findings.length;
      noise += review.findings.filter(
        (f) => f.matchedThreadId === null && f.unmatchedValidity === "noise",
      ).length;
      validUnmatched += review.findings.filter(
        (f) => f.matchedThreadId === null && f.unmatchedValidity === "valid",
      ).length;
    }
    return {
      kind,
      humanThreads,
      coveredThreads: covered,
      coveragePct: pct(covered, humanThreads),
      findings,
      noiseFindings: noise,
      validUnmatched,
      noisePct: pct(noise, findings),
    };
  });
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm test:unit`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add eval/shared.ts eval/score.ts eval/score.test.ts
git commit -m "Add eval harness shared types and scorecard math"
```

---

### Task 10: `eval:prepare` — held-out PR selection

**Files:**
- Modify: `web/package.json` (add tsx + `eval:prepare` script)
- Create: `web/eval/prepare.ts`

**Interfaces:**
- Consumes: `ExportBundle`, `EvalManifest`, helpers (Task 9); `buildThreadsForPr`, exported (Task 3); `isBot` (Task 1).
- Produces: run directory `web/eval/runs/<owner>-<name>-<yyyy-mm-dd>/` containing `manifest.json` (an `EvalManifest`) and `persona.md` (the bundle's doc). Used by Tasks 11–13.

- [ ] **Step 1: Install tsx and add the script**

```bash
pnpm add -D tsx
```

In `web/package.json` scripts (node's `--env-file-if-exists` loads `.env.local` the way Next does; `--import tsx` is the documented tsx loader form for Node ≥20.6):

```json
    "eval:prepare": "node --env-file-if-exists=.env.local --import tsx eval/prepare.ts"
```

- [ ] **Step 2: Write `web/eval/prepare.ts`**

```ts
import fs from "node:fs";
import { buildThreadsForPr } from "../lib/github";
import { isBot } from "../lib/prescreen";
import {
  getArg,
  octokit,
  readJson,
  writeJson,
  type EvalManifest,
  type ExportBundle,
  type HoldoutPr,
} from "./shared";

const MAX_STREAM_PAGES = 10;

async function main() {
  const repo = getArg("repo");
  const exportPath = getArg("export");
  const count = Number(getArg("count", "5"));
  const minThreads = Number(getArg("min-threads", "3"));
  const [owner, name] = repo.split("/");
  if (!owner || !name) {
    console.error(`--repo must be owner/name, got: ${repo}`);
    process.exit(1);
  }

  const bundle = readJson<ExportBundle>(exportPath);
  const trained = new Set(bundle.trainedPrNumbers);
  const gh = octokit();

  // Same ranking signal as the app's review_activity strategy: walk the
  // repo-wide review-comment stream and count human comments per PR.
  const countByPr = new Map<number, number>();
  for (let page = 1; page <= MAX_STREAM_PAGES; page++) {
    const { data: comments } = await gh.rest.pulls.listReviewCommentsForRepo({
      owner,
      repo: name,
      sort: "created",
      direction: "desc",
      per_page: 100,
      page,
    });
    for (const c of comments) {
      if (isBot(c.user)) continue;
      const prNum = Number(c.pull_request_url.split("/").pop());
      if (!Number.isFinite(prNum) || trained.has(prNum)) continue;
      countByPr.set(prNum, (countByPr.get(prNum) ?? 0) + 1);
    }
    if (comments.length < 100) break;
  }

  const candidates = [...countByPr.entries()]
    .sort(([, a], [, b]) => b - a)
    .map(([n]) => n);

  const holdout: HoldoutPr[] = [];
  for (const prNumber of candidates) {
    if (holdout.length >= count) break;
    const { data: pr } = await gh.rest.pulls.get({ owner, repo: name, pull_number: prNumber });
    if (!pr.merged_at) continue;
    const { data: comments } = await gh.rest.pulls.listReviewComments({
      owner,
      repo: name,
      pull_number: prNumber,
      per_page: 100,
    });
    // Substantive human threads only — the same bar the persona trained on.
    const threads = buildThreadsForPr(pr, comments).filter((t) => !t.prescreen);
    if (threads.length < minThreads) continue;
    holdout.push({
      prNumber,
      title: pr.title,
      url: pr.html_url,
      humanThreads: threads.map((t) => ({
        threadId: t.threadId,
        path: t.path,
        rootAuthor: t.comments[0].author,
        rootBody: t.comments[0].body.slice(0, 2000),
        replyCount: t.comments.length - 1,
      })),
    });
    console.log(`  holdout: PR #${prNumber} (${threads.length} human threads) — ${pr.title}`);
  }

  if (holdout.length === 0) {
    console.error("No eligible held-out PRs found — lower --min-threads or pick a busier repo.");
    process.exit(1);
  }

  const runDir = getArg(
    "out",
    `eval/runs/${owner}-${name}-${new Date().toISOString().slice(0, 10)}`,
  );
  const manifest: EvalManifest = {
    version: 1,
    repo,
    createdAt: new Date().toISOString(),
    exportPath,
    trainedPrNumbers: bundle.trainedPrNumbers,
    holdout,
  };
  writeJson(`${runDir}/manifest.json`, manifest);
  fs.writeFileSync(`${runDir}/persona.md`, bundle.doc);
  console.log(`Wrote ${runDir}/manifest.json (${holdout.length} PRs) and persona.md`);
}

void main();
```

- [ ] **Step 3: Verify with a throwaway bundle**

```bash
node -e 'require("fs").mkdirSync("eval/tmp",{recursive:true});require("fs").writeFileSync("eval/tmp/export.json",JSON.stringify({version:1,repo:"puma/puma",generatedAt:"2026-07-17T00:00:00Z",model:"claude-sonnet-4-6",doc:"# Code Review Steering Doc\n(placeholder)",trainedPrNumbers:[],goodThreads:[],badThreads:[]}))'
pnpm eval:prepare -- --repo puma/puma --export eval/tmp/export.json --count 2 --out eval/tmp/run
cat eval/tmp/run/manifest.json | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const m=JSON.parse(d);console.log(m.holdout.map(p=>[p.prNumber,p.humanThreads.length]))})"
rm -rf eval/tmp
```

Expected: two PRs, each with ≥3 human threads; `persona.md` present. (If `pnpm eval:prepare` fails on the `--import tsx` loader, fall back to `"eval:prepare": "tsx --env-file-if-exists=.env.local eval/prepare.ts"` and re-verify.)

- [ ] **Step 4: Commit**

```bash
git add package.json pnpm-lock.yaml eval/prepare.ts
git commit -m "Select held-out merged PRs for eval runs, excluding the trained set"
```

---

### Task 11: `eval:run` — baseline and steered reviews

**Files:**
- Modify: `web/package.json` (add `eval:run` script)
- Create: `web/eval/run.ts`

**Interfaces:**
- Consumes: manifest + `persona.md` (Task 10); helpers (Task 9).
- Produces: per PR, `pr-<n>/baseline.md` and `pr-<n>/steered.md` in the run dir, plus `run.json` (`{ model, generatedAt }`). Reviews are markdown finding lists — one `- **<file>** — <issue>` bullet per finding (the judge parses this shape). Used by Task 12.

- [ ] **Step 1: Add the script**

```json
    "eval:run": "node --env-file-if-exists=.env.local --import tsx eval/run.ts"
```

- [ ] **Step 2: Write `web/eval/run.ts`**

```ts
import fs from "node:fs";
import {
  anthropic,
  extractText,
  getArg,
  octokit,
  readJson,
  writeJson,
  type EvalManifest,
} from "./shared";

const DIFF_MAX_CHARS = 60_000;

const REVIEWER_SYSTEM = `You are an experienced senior engineer reviewing a pull request. Identify the issues genuinely worth raising — correctness, design, maintainability, tests, docs. Skip praise and filler.

Format: one markdown bullet per finding, exactly:
- **<file path>** — <the issue, 1-3 sentences>

Raise only findings you would actually post as review comments. If the diff gives you nothing worth raising, output a single bullet saying so.`;

async function main() {
  const runDir = getArg("run-dir");
  const model = getArg("model", "claude-sonnet-4-6");
  const manifest = readJson<EvalManifest>(`${runDir}/manifest.json`);
  const persona = fs.readFileSync(`${runDir}/persona.md`, "utf8");
  const [owner, name] = manifest.repo.split("/");
  const gh = octokit();
  const claude = anthropic();

  writeJson(`${runDir}/run.json`, { model, generatedAt: new Date().toISOString() });

  const steeredSystem = `${REVIEWER_SYSTEM}

Additionally, follow this team-specific steering document. It defines what this team flags, what it deliberately does not flag, and the voice it uses:

${persona}`;

  let failures = 0;
  for (const pr of manifest.holdout) {
    const prDir = `${runDir}/pr-${pr.prNumber}`;
    const targets = [
      { kind: "baseline", system: REVIEWER_SYSTEM, file: `${prDir}/baseline.md` },
      { kind: "steered", system: steeredSystem, file: `${prDir}/steered.md` },
    ].filter((t) => !fs.existsSync(t.file)); // resume: skip what's done
    if (targets.length === 0) {
      console.log(`PR #${pr.prNumber}: already done, skipping`);
      continue;
    }

    try {
      await runPr(pr, targets);
    } catch (err) {
      // Rate blips and transient API errors: keep going; a re-run resumes
      // exactly the PRs that failed (their files don't exist yet).
      failures++;
      console.error(`PR #${pr.prNumber}: failed (${err instanceof Error ? err.message : err}) — re-run to resume`);
    }
  }
  if (failures > 0) process.exit(1);

  async function runPr(
    pr: EvalManifest["holdout"][number],
    targets: { kind: string; system: string; file: string }[],
  ) {
    const prDir = `${runDir}/pr-${pr.prNumber}`;
    const [{ data: pull }, { data: files }] = await Promise.all([
      gh.rest.pulls.get({ owner, repo: name, pull_number: pr.prNumber }),
      gh.rest.pulls.listFiles({ owner, repo: name, pull_number: pr.prNumber, per_page: 100 }),
    ]);
    let diff = files
      .map((f) => `--- ${f.filename}\n${f.patch ?? "(binary or too large to display)"}`)
      .join("\n\n");
    if (diff.length > DIFF_MAX_CHARS) diff = `${diff.slice(0, DIFF_MAX_CHARS)}\n…[diff truncated]`;

    const prompt = [
      `PR #${pr.prNumber}: ${pull.title}`,
      "",
      pull.body ?? "(no description)",
      "",
      "## Diff",
      diff,
    ].join("\n");

    for (const target of targets) {
      const res = await claude.messages.create({
        model,
        max_tokens: 8000,
        system: target.system,
        messages: [{ role: "user", content: prompt }],
      });
      fs.mkdirSync(prDir, { recursive: true });
      fs.writeFileSync(target.file, extractText(res));
      console.log(`PR #${pr.prNumber}: wrote ${target.kind} (stop: ${res.stop_reason})`);
    }
  }
}

void main();
```

- [ ] **Step 3: Verify on a one-PR dry run**

Re-create the throwaway run from Task 10 Step 3 with `--count 1 --out eval/tmp/run`, then:

```bash
pnpm eval:run -- --run-dir eval/tmp/run
ls eval/tmp/run/pr-*/
```

Expected: `baseline.md` and `steered.md` exist and contain `- **...** —` bullets; re-running prints "already done". Clean up: `rm -rf eval/tmp`.

- [ ] **Step 4: Commit**

```bash
git add package.json eval/run.ts
git commit -m "Generate baseline and steered reviews for held-out PRs"
```

---

### Task 12: `eval:judge` — Opus matching against human threads

**Files:**
- Modify: `web/package.json` (add `eval:judge` script)
- Create: `web/eval/judge.ts`
- Create: `web/eval/judge.test.ts`

**Interfaces:**
- Consumes: run dir with reviews (Task 11); `Judgment`/`Finding` types + helpers (Task 9).
- Produces: `pr-<n>/judgment.json` (a `Judgment`) per PR; `parseJudgment(raw: string, prNumber: number): Judgment | null` exported for tests. Used by Task 13.

- [ ] **Step 1: Write the failing test — `web/eval/judge.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { parseJudgment } from "./judge";

const valid = JSON.stringify({
  prNumber: 7,
  reviews: [
    { kind: "baseline", findings: [{ summary: "s", matchedThreadId: 1, unmatchedValidity: null, rationale: "r" }] },
    { kind: "steered", findings: [] },
  ],
});

describe("parseJudgment", () => {
  it("parses valid judgment JSON", () => {
    expect(parseJudgment(valid, 7)?.reviews).toHaveLength(2);
  });
  it("accepts fenced JSON", () => {
    expect(parseJudgment("```json\n" + valid + "\n```", 7)).not.toBeNull();
  });
  it("rejects the wrong prNumber", () => {
    expect(parseJudgment(valid, 99)).toBeNull();
  });
  it("rejects garbage and missing reviews", () => {
    expect(parseJudgment("not json", 7)).toBeNull();
    expect(parseJudgment('{"prNumber":7}', 7)).toBeNull();
  });
  it("normalizes malformed findings fields", () => {
    const sloppy = JSON.stringify({
      prNumber: 7,
      reviews: [
        { kind: "baseline", findings: [{ summary: "s", matchedThreadId: "none", unmatchedValidity: "iffy", rationale: 3 }] },
        { kind: "steered", findings: [] },
      ],
    });
    const parsed = parseJudgment(sloppy, 7);
    expect(parsed?.reviews[0].findings[0]).toEqual({
      summary: "s",
      matchedThreadId: null,
      unmatchedValidity: null,
      rationale: "",
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test:unit`
Expected: FAIL — cannot resolve `./judge`.

- [ ] **Step 3: Write `web/eval/judge.ts`** and add the script

```json
    "eval:judge": "node --env-file-if-exists=.env.local --import tsx eval/judge.ts"
```

```ts
import fs from "node:fs";
import {
  anthropic,
  extractText,
  getArg,
  readJson,
  stripJsonFences,
  writeJson,
  type EvalManifest,
  type Finding,
  type HoldoutPr,
  type Judgment,
} from "./shared";

const JUDGE_MODEL = "claude-opus-4-8";

const JUDGE_SYSTEM = `You evaluate AI-generated code reviews against ground truth: the review threads human reviewers actually left on the same pull request.

For each finding in each review, decide:
1. Does it raise substantially the same issue as one of the numbered human threads? Match by meaning, not wording. If yes, set matchedThreadId to that thread's id (several findings may match one thread). Set unmatchedValidity to null.
2. If it matches no human thread, set matchedThreadId to null and judge it: "valid" (a real, reasonable issue the humans happened not to raise) or "noise" (wrong, trivial, pedantic, or against the team's evident norms).

Return ONLY JSON in exactly this shape:
{"prNumber": <n>, "reviews": [{"kind": "baseline", "findings": [{"summary": "<short restatement>", "matchedThreadId": <id or null>, "unmatchedValidity": "valid" | "noise" | null, "rationale": "<one sentence>"}]}, {"kind": "steered", "findings": [...]}]}`;

// Exported for tests. Strict on structure, forgiving on field values —
// anything malformed inside a finding normalizes rather than discards.
export function parseJudgment(raw: string, prNumber: number): Judgment | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFences(raw));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.prNumber !== prNumber || !Array.isArray(obj.reviews)) return null;
  const reviews = obj.reviews
    .filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null)
    .filter((r) => r.kind === "baseline" || r.kind === "steered")
    .map((r) => ({
      kind: r.kind as "baseline" | "steered",
      findings: (Array.isArray(r.findings) ? r.findings : [])
        .filter((f): f is Record<string, unknown> => typeof f === "object" && f !== null)
        .map(
          (f): Finding => ({
            summary: typeof f.summary === "string" ? f.summary : "",
            matchedThreadId: typeof f.matchedThreadId === "number" ? f.matchedThreadId : null,
            unmatchedValidity:
              f.unmatchedValidity === "valid" || f.unmatchedValidity === "noise"
                ? f.unmatchedValidity
                : null,
            rationale: typeof f.rationale === "string" ? f.rationale : "",
          }),
        ),
    }));
  if (reviews.length !== 2) return null;
  return { prNumber, reviews };
}

function formatHumanThreads(pr: HoldoutPr): string {
  return pr.humanThreads
    .map(
      (t) =>
        `- threadId ${t.threadId} (${t.path}, ${t.replyCount} replies) ${t.rootAuthor}: ${t.rootBody}`,
    )
    .join("\n");
}

async function main() {
  const runDir = getArg("run-dir");
  const manifest = readJson<EvalManifest>(`${runDir}/manifest.json`);
  const claude = anthropic();

  for (const pr of manifest.holdout) {
    const prDir = `${runDir}/pr-${pr.prNumber}`;
    const out = `${prDir}/judgment.json`;
    if (fs.existsSync(out)) {
      console.log(`PR #${pr.prNumber}: judged, skipping`);
      continue;
    }
    const baseline = fs.readFileSync(`${prDir}/baseline.md`, "utf8");
    const steered = fs.readFileSync(`${prDir}/steered.md`, "utf8");

    const prompt = [
      `PR #${pr.prNumber}: ${pr.title}`,
      "",
      "## Human review threads (ground truth)",
      formatHumanThreads(pr),
      "",
      "## Baseline review",
      baseline,
      "",
      "## Steered review",
      steered,
    ].join("\n");

    const res = await claude.messages.create({
      model: JUDGE_MODEL,
      max_tokens: 8000,
      system: JUDGE_SYSTEM,
      messages: [{ role: "user", content: prompt }],
    });
    const judgment = parseJudgment(extractText(res), pr.prNumber);
    if (!judgment) {
      fs.writeFileSync(`${prDir}/judgment-error.txt`, extractText(res));
      console.error(`PR #${pr.prNumber}: unparseable judgment — raw output saved, continuing`);
      continue;
    }
    writeJson(out, judgment);
    console.log(`PR #${pr.prNumber}: judged (${judgment.reviews.map((r) => r.findings.length).join("/")} findings)`);
  }
}

void main();
```

- [ ] **Step 4: Run tests**

Run: `pnpm test:unit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add package.json eval/judge.ts eval/judge.test.ts
git commit -m "Judge eval reviews against human ground truth with Opus"
```

---

### Task 13: `eval:report` + committed smoke run

**Files:**
- Modify: `web/package.json` (add `eval:report` script)
- Create: `web/eval/report.ts`
- Create: `web/eval/smoke/export.json`
- Create: `web/eval/runs/` (first committed run, produced by the smoke)

**Interfaces:**
- Consumes: manifest, judgments, `run.json`, `scoreRun` (Tasks 9–12).
- Produces: `scorecard.md` in the run dir — the harness's user-facing artifact.

- [ ] **Step 1: Write `web/eval/report.ts`** and add the script

```json
    "eval:report": "node --env-file-if-exists=.env.local --import tsx eval/report.ts"
```

```ts
import fs from "node:fs";
import { scoreRun } from "./score";
import { getArg, readJson, type EvalManifest, type Judgment } from "./shared";

async function main() {
  const runDir = getArg("run-dir");
  const manifest = readJson<EvalManifest>(`${runDir}/manifest.json`);
  const run = fs.existsSync(`${runDir}/run.json`)
    ? readJson<{ model: string; generatedAt: string }>(`${runDir}/run.json`)
    : { model: "unknown", generatedAt: "unknown" };

  const judgments: Judgment[] = [];
  for (const pr of manifest.holdout) {
    const file = `${runDir}/pr-${pr.prNumber}/judgment.json`;
    if (fs.existsSync(file)) judgments.push(readJson<Judgment>(file));
  }
  const [baseline, steered] = scoreRun(manifest, judgments);

  const perPr = manifest.holdout.map((pr) => {
    const j = judgments.find((x) => x.prNumber === pr.prNumber);
    const covered = (kind: "baseline" | "steered") => {
      const review = j?.reviews.find((r) => r.kind === kind);
      if (!review) return "—";
      const matched = new Set(
        review.findings
          .map((f) => f.matchedThreadId)
          .filter((id): id is number => id !== null && pr.humanThreads.some((t) => t.threadId === id)),
      );
      return `${matched.size}/${pr.humanThreads.length}`;
    };
    return `| [#${pr.prNumber}](${pr.url}) | ${pr.humanThreads.length} | ${covered("baseline")} | ${covered("steered")} |`;
  });

  const lines = [
    `# Eval scorecard — ${manifest.repo}`,
    "",
    `Run: \`${runDir}\` · created ${manifest.createdAt} · model under test: ${run.model} · judge: claude-opus-4-8`,
    `Judged ${judgments.length} of ${manifest.holdout.length} held-out PRs.`,
    "",
    "| metric | baseline | steered |",
    "| --- | --- | --- |",
    `| coverage of human-raised issues | ${baseline.coveragePct}% (${baseline.coveredThreads}/${baseline.humanThreads}) | ${steered.coveragePct}% (${steered.coveredThreads}/${steered.humanThreads}) |`,
    `| noise rate | ${baseline.noisePct}% (${baseline.noiseFindings}/${baseline.findings}) | ${steered.noisePct}% (${steered.noiseFindings}/${steered.findings}) |`,
    `| valid findings humans missed | ${baseline.validUnmatched} | ${steered.validUnmatched} |`,
    `| total findings | ${baseline.findings} | ${steered.findings} |`,
    "",
    "## Per-PR coverage",
    "",
    "| PR | human threads | baseline | steered |",
    "| --- | --- | --- | --- |",
    ...perPr,
    "",
    "Per-finding rationales live in each `pr-<n>/judgment.json` — spot-check them; the judge is evidence, not verdict.",
  ];
  fs.writeFileSync(`${runDir}/scorecard.md`, lines.join("\n"));
  console.log(`Wrote ${runDir}/scorecard.md`);
  console.log(lines.slice(4, 11).join("\n"));
}

void main();
```

- [ ] **Step 2: Create the smoke bundle — `web/eval/smoke/export.json`**

A minimal handwritten bundle: it exercises pipeline mechanics, not persona quality (that comes from a real curated export).

```json
{
  "version": 1,
  "repo": "puma/puma",
  "generatedAt": "2026-07-17T00:00:00Z",
  "model": "claude-sonnet-4-6",
  "doc": "# Code Review Steering Doc\n\n## Review rules\n\n### Platform\n- **When:** a change touches thread lifecycle, socket handling, or shared mutable state.\n  **Check:** trace the lock ordering and ask what happens under concurrent restart; flag any state mutated outside the owning thread.\n\n### Domain\n- **When:** a change alters default server behavior or configuration.\n  **Check:** push back unless backward compatibility is preserved or the changelog calls out the break explicitly.\n\n### Educator\n- **When:** a contributor's first PR misses a project convention.\n  **Check:** explain the convention and link prior art rather than just requesting the change.\n\n## Don't flag\n- Don't flag formatting or style that RuboCop already enforces.\n- Don't flag missing tests on documentation-only changes.\n\n## Voice\n- Direct but collegial; questions over commands (\"what happens if the reaper fires here?\").",
  "trainedPrNumbers": [],
  "goodThreads": [],
  "badThreads": []
}
```

- [ ] **Step 3: Run the smoke end-to-end**

Costs roughly a dollar in API calls (2 PRs × 2 Sonnet reviews + 2 Opus judgments). Run each step, checking output before the next:

```bash
pnpm eval:prepare -- --repo puma/puma --export eval/smoke/export.json --count 2
# note the printed run dir, e.g. eval/runs/puma-puma-2026-07-17
pnpm eval:run    -- --run-dir eval/runs/puma-puma-<date>
pnpm eval:judge  -- --run-dir eval/runs/puma-puma-<date>
pnpm eval:report -- --run-dir eval/runs/puma-puma-<date>
cat eval/runs/puma-puma-<date>/scorecard.md
```

Expected: scorecard renders both metric rows and the per-PR table with real numbers. The smoke persona is thin, so do not read anything into which side "wins" — mechanics only.

- [ ] **Step 4: Run all tests**

Run: `pnpm test:unit && pnpm build`
Expected: PASS.

- [ ] **Step 5: Commit (runs are committed by design — they're the regression record)**

```bash
git add package.json eval/report.ts eval/smoke/export.json eval/runs/
git commit -m "Add eval scorecard reporting and commit the first smoke run"
```

---

### Task 14: Documentation — PROJECT.md and CLAUDE.md

**Files:**
- Modify: `PROJECT.md` (repo root)
- Modify: `CLAUDE.md` (repo root — note: may already hold unrelated uncommitted edits; add these lines but commit only if the tree is otherwise clean, else ask the user)

**Interfaces:** none — bookkeeping per repo convention (new items at section bottoms; `[x]` + SHA).

- [ ] **Step 1: Append to PROJECT.md "Shipped slices"** (fill in real SHAs from `git log`)

```markdown
- [x] **S7** — Ingestion enrichment: PR bodies + linked-issue context (`Closes #N`), regex prescreen flags on thread roots, Haiku pre-rank via `/api/classify`; TriageView auto-skips flagged threads with a reversible `auto N · review` audit counter (`<sha>`, `<sha>`)
- [x] **S8** — Distillation v2: reviewer-instruction format (When/Check/Example rules, Don't-flag anti-rules from the bad set, Voice), stratified 50/15 sampling caps, `max_tokens` 16384 + in-band truncation marker, eval-bundle export (`<sha>`)
- [x] **S9** — Eval harness: `pnpm eval:prepare|run|judge|report` — held-out-PR replay, baseline vs steered, Opus judge, committed scorecards in `web/eval/runs/` (`<sha>`)
```

- [ ] **Step 2: Check off the shipped backlog items** (leave lines in place, append SHAs): linked-issue ingest (8/3), pre-screen (5/3), LLM autoclassifier (5/3), sampling cap (5/3), `max_tokens` truncation (2/1).

- [ ] **Step 3: Update CLAUDE.md** — in the Architecture section add `/api/classify` and the eval commands; note cache envelope v3 (hints + prContexts) under "Client caching"; note the new `Verdict = good | bad | auto-bad` value in the `triage:{repo}` map.

- [ ] **Step 4: Commit**

```bash
git add PROJECT.md CLAUDE.md
git commit -m "Record the persona-engine and eval-harness slices in project docs"
```

---

## Post-plan checkpoints (not tasks)

- **Real eval:** the smoke run proves mechanics. The first meaningful scorecard needs a human-curated export bundle — a maintainer triages a repo they know (e.g. `puma/puma`), exports, and runs the chain. Success criteria from the spec: steered coverage > baseline, steered noise ≤ baseline.
- **Sonnet vs Opus:** re-run `eval:run` with `--model claude-opus-4-7` (or newer) into a second run dir and compare scorecards — resolves the PROJECT.md open decision with data.
