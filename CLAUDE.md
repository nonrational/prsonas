# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

The product (**prsonas** / PR Persona Extractor) ingests review-comment threads from a public GitHub repo, lets the user keyboard-triage them as good/bad, and asks Claude to distill the "good" set into a code-review steering doc.

The web app lives in `web/`. The repo root holds the planning tracker (`PROJECT.md`) and reference `steering-*.md` files in `examples/`.

## Commands

All commands run from `web/`. Package manager is **pnpm** (`pnpm-workspace.yaml` is at the web level, not the repo root). Node 26.2.0 is pinned in `.tool-versions`.

```bash
cd web
pnpm install
pnpm dev      # next dev — localhost:3000
pnpm build    # next build
pnpm start    # next start (after build)
pnpm lint     # eslint (eslint-config-next)
pnpm test:unit # vitest
pnpm test:e2e  # playwright; needs both env vars set
```

There is no typecheck script — `pnpm build` is the type-check (Next.js runs `tsc` as part of the build).

Two env vars are required (copy `web/.env.example`):

- `GITHUB_TOKEN` — public_repo scope; raises the rate limit from 60/hr to 5k/hr.
- `ANTHROPIC_API_KEY` — used by `/api/generate` and `/api/classify`.

## Architecture

Single-page Next.js 16 App Router app. All UX lives in one stateful client component, `LandingExperience`, which owns a `Phase` discriminated union (`landing` → `loading` → `triaging` → `generating` | `error`) plus the fetched queue. Child views are dumb:

- `TriageView` — keyboard-driven (F/J + arrow keys) thread classification. Owns only `classifications` + derived `cursor`. **Cursor is derived via `useMemo`, never stored** — the prior stored-cursor implementation caused an inter-batch flash when progressive-fetch batches arrived and the stale cursor briefly indexed the new (longer) array. Don't reintroduce stored cursor state. See the bug entry in `PROJECT.md`.
- `GenerationView` — POSTs to `/api/generate` and streams the response into a `<pre>` block, with `.md` download.
- `LandingExperience` lifts the queue state because both progressive prefetch and the synchronous prefetch lock (`fetchingRef`) need to live alongside `threads[]` — see S4 in `PROJECT.md`.

Routing:

- `/` — landing form, pre-filled with `https://github.com/puma/puma`.
- `/r/[owner]/[repo]` — same component, auto-submits the slug. URL is updated via `router.replace` after the first successful fetch so the triage view is deep-linkable.
- `/triage` — fixture-driven fallback that reads `web/fixtures/sample-threads.json`. Kept in the build as a fallback if the live GitHub API rate-limits.

### Server endpoints

- `GET /api/threads?repo=…&n=…&skip=…&sort=…` (`web/app/api/threads/route.ts`) — Octokit. Two sort strategies in `lib/github.ts`:
  - `updated`: list closed PRs sorted by updated, filter to merged, group review comments by `in_reply_to_id`. Available as a manual fallback via `?sort=updated`.
  - `review_activity` (default): pull one page (100 comments) of the repo-level review-comment stream, drop bots (`user.type === "Bot"` or `/\[bot\]$/`), rank PRs by human review-comment density, then refetch each top PR's complete comment list. **Paginated** — the client walks back in time by incrementing `commentPage`; the route signals `exhausted` on a short page. Incoming threads are deduped by `threadId` client-side, so PRs spanning page boundaries don't duplicate.
  - If `updated` returns zero threads on the first call, the route auto-falls-back to `review_activity` and echoes back the strategy actually used in the JSON (`sort` field). The client persists that strategy and uses it for subsequent prefetch calls.
- `POST /api/generate` (`web/app/api/generate/route.ts`) — streams Anthropic `claude-sonnet-4-6` output as `text/plain`. **Deliberately no prompt caching** (see the comment in `web/lib/claude.ts`): the system prompt alone is below Sonnet's 2,048-token cacheable minimum (silent no-op), and a breakpoint on the thread payload would pay the 25% write premium on every distinct good set with reads only on byte-identical regeneration — net loss in the expected one-shot case. Don't reintroduce `cache_control` without rechecking that math. Mid-stream failures are sent in-band via `STREAM_ERROR_MARKER` (`web/lib/streamError.ts`), which `GenerationView` splits back out.

### Client caching

Two distinct localStorage layers, do not conflate:

- `triage:{owner}/{repo}` — user's good/bad classifications. Written by `TriageView` after hydration.
- `triage-cache:{owner}/{repo}` — fetched queue snapshot (threads + `prsFetched` + `commentPage` + `sort` + `exhausted`). Versioned envelope, 6h TTL, written by `LandingExperience`. Cold-load to `/r/owner/repo` hits the cache and skips re-fetch entirely — see `lib/triageCache.ts`.

### Progressive fetch

`LandingExperience.loadMore` is called by `TriageView` when the cursor lands within `PREFETCH_LOOKAHEAD` (3) of the queue end. Batch sizes grow `5 → 10 → 20` to amortize the cold start. A `fetchingRef` synchronously blocks concurrent triggers. Incoming threads are deduped by `threadId` against the existing queue.

## Project conventions

`PROJECT.md` is the source of truth for in-flight work; treat it the way you'd treat a tracker.

- **New items go at the bottom** of the relevant section (Shipped slices, Polish, Bugs, Fresh Eyes, Backlog, Decisions).
- **Check `[x]` and leave the line in place** — the history is the value.
- **Append the commit SHA in parens** when checking off (`(abc1234)`), so the line cross-references the work.
- The `file-to-project-md` skill is wired for this repo; prefer it when logging a bug, decision, or backlog item rather than editing `PROJECT.md` by hand.

## Models

- Generation: `claude-sonnet-4-6` (see `web/lib/claude.ts`). Opus 4.7 comparison is noted as an open question — don't swap models without a deliberate decision.
- The repo-wide `examples/steering-*.md` files are reference outputs from other tools (Rails, Next.js); they're inputs to thinking, not part of the build.

## Agent skills

### Issue tracker

Issues are tracked in this repo's GitHub Issues via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default label vocabulary — the five canonical role names used as-is. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
