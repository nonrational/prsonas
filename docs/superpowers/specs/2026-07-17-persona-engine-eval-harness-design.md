# Persona Engine + Eval Harness — Design

**Date:** 2026-07-17\
**Status:** Approved (brainstorm session)\
**Scope:** Sub-project 1 of the production roadmap

## Context and decision trail

prsonas today: hand-triage review threads from a public repo, distill the good set into a
three-archetype steering doc. The production goal, decided in this brainstorm:

- **Persona unit:** team-level taste doc (not per-reviewer models).
- **Consumer:** prsonas grows its own CI review bot — a GitHub App that posts steered
  reviews on new PRs.
- **First user:** the team, on private org repos.
- **Triage:** human curates, LLM pre-filters. The maintainer stays the taste gate; the
  machine eats the noise.
- **Sequencing:** quality-first. A review bot lives or dies on noise; persona quality is
  fully testable with zero new infra, so prove it before building the App.

## Roadmap decomposition

1. **Persona engine + eval harness** — this spec.
2. **Team infra** — GitHub App, org install flow, server-side storage replacing
   localStorage. Own brainstorm later.
3. **Review bot** — webhook on PR open → steered review → post comments, with noise
   controls. Own brainstorm later.

Interim dogfood (optional, cheap): drop generated personas into `claude-code-action`
instructions on our own repos while 2 and 3 are built.

## Goal and success criteria

Given a repo and ~15 minutes of maintainer curation, produce a steering doc that
measurably improves an AI review of that repo's PRs.

Measured by the eval harness on held-out merged PRs:

- **Coverage:** the steered review surfaces more of the issues human reviewers actually
  raised than the unsteered baseline.
- **Noise:** findings no human raised and the judge deems invalid stay at or below the
  baseline's rate.
- **Curation time:** a maintainer reaches a generation-ready good set in ~15 minutes.
- **Face validity:** a maintainer reads the doc and says "that's us" (spot-check, not a
  metric).

The Sonnet-vs-Opus generation question (`PROJECT.md` open decision) is resolved with
harness data, not vibes.

## Design

### 1. Ingestion enrichment (`web/lib/github.ts` + new module)

**Linked-issue ingest** (backlog 8/3 — "the real fix" for thin public comments). Parse
the PR body for GitHub closing keywords (`close[sd]?`, `fix(e[sd])?`, `resolve[sd]?` +
`#N`, same-repo only). Fetch the linked issue's title, body, and comments (capped, first
~20). Attach to the PR's threads payload labeled as issue context so distillation can
weight design discussion separately from line comments. ~1–2 extra API calls per PR.

**PR description** included in each thread's payload alongside title/URL.

**Regex pre-screen** (backlog 5/3). Server-side, in `buildThreadsForPr`: flag threads
whose root is bot-authored (`user.type === "Bot"` or `/\[bot\]$/`), starts with a
` ```suggestion ` block, is a single word (lgtm / ditto / done), or matches
`/^(nit|style)[:,\s]/i`. Flags ship in the payload; the client auto-classifies flagged
threads as bad, reversibly, with an "auto-classified N" audit count in the counter bar.

**Haiku pre-rank** (backlog 5/3). New batch endpoint `POST /api/classify`: runs
`claude-haiku-4-5` over threads that survive the regex screen, returning
`likelyGood | likelyBad | unsure` plus a one-line rationale per thread. Called
client-side after threads arrive; results cached in the `triage-cache` envelope (version
bump). TriageView consumes the hints: `likelyBad` auto-skips (reversible, same audit
affordance), `likelyGood` renders a "model agrees" marker and sorts first, `unsure`
renders as-is. Classification failure degrades to `unsure` — never blocks triage.

### 2. Distillation upgrade (`web/lib/claude.ts`)

The consumer is a reviewer bot, so the output format shifts from persona essays to
**reviewer instructions**:

- **Rules with triggers:** "when a PR touches X, check Y", each backed by a verbatim
  quote + PR link from the good set.
- **Anti-rules:** "don't flag: …" — learned from a compact sample of the *bad* set,
  which currently gets thrown away. The prompt receives a capped negative sample labeled
  "the team considers these not worth emulating."
- **Voice samples:** short verbatim excerpts establishing tone.
- Platform / Domain / Educator survive as internal organization of the rules, not as
  essay sections.

**Sampling cap** (backlog 5/3): at generate time, cap the good set (~50 threads,
stratified by PR then author, most-recent-first) and the bad sample (~15). The UI states
what was sampled.

**Truncation guard** (backlog 2/1): raise `max_tokens` to 16384 and check `stop_reason`;
a capped doc flips the status pill to a truncation warning instead of "done".

Single-shot generation stays. Map-reduce for 1000+ thread corpora remains backlog.

**Curated-set export:** a small affordance (JSON download from the triage/generation
view) that dumps the good set, bad sample, generated doc, and the list of PR numbers it
trained on. This is the eval harness's input — classifications live in browser
localStorage, which a CLI can't read.

### 3. Eval harness (`web/eval/`, CLI via pnpm scripts)

Held-out PR replay, no UI. Four steps, each idempotent and resumable per PR:

1. **`eval:prepare`** — given a repo and the export manifest, select held-out merged
   PRs (default 5, flag-adjustable): dense human review (≥3 human threads), not in the
   persona's training PR list. Writes a manifest.
2. **`eval:run`** — for each held-out PR, fetch title/body/diff (capped) and generate
   two reviews with the same model: baseline (no persona) and steered (persona doc as
   system instructions). Parameterized by model so Sonnet-vs-Opus is one flag.
3. **`eval:judge`** — an Opus judge (`claude-opus-4-8`) matches each review finding against the PR's
   actual human threads (covered / not), and rules unmatched findings valid or noise,
   with per-finding rationale.
4. **`eval:report`** — scorecard markdown per run: coverage %, noise rate, finding
   counts, per-PR detail. Runs land in `web/eval/runs/` and are committed, so prompt
   iterations diff cleanly. `examples/review-baseline.md` vs `review-steered.md` is the
   hand-run prototype of exactly this.

## Non-goals (this sub-project)

GitHub App, webhooks, server-side DB, posting comments, private-repo auth, multi-tenant
anything. localStorage and the PAT-based fetch path stay as-is.

## Error handling

- GitHub rate limits: enrichment adds ~1–2 calls/PR; stays well under the authed 5k/hr.
  Eval scripts back off and resume.
- Haiku classify failures → `unsure`, triage never blocks.
- Generation truncation surfaces via `stop_reason` check.
- Eval steps write per-PR artifacts as they go; re-running skips completed PRs.

## Testing

- The eval harness **is** the test for persona quality; its committed scorecards are the
  regression record.
- Unit-test the closing-keyword parser and regex screen (cheap, pure functions).
- Existing Playwright e2e extends only where triage UI behavior changes (auto-skip
  audit count, hint markers).
