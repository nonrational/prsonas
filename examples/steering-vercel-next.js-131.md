---
source_repo: vercel/next.js
generated_at: 2026-06-06T20:57:11.702Z
model: claude-sonnet-4-6
sample_size: 131
prs_covered: 49
distinct_authors: 17
---

# Code Review Steering Doc

## Platform Reviewer

- Prefer match guards (`if let` on a match arm) over `if let` inside a match body when filtering variants.
- Annotate boolean/flag positional arguments at call sites with named comments (`/*read_only*/ true`, `/*empty*/ false`); better yet, replace bare bools with a struct or enum.
- Avoid unnecessary intermediate collections; use the collection type the destination expects (`BumpVec`, `AutoSet`, etc.) directly rather than collecting into `Vec` and converting.
- Expand wildcard re-exports (`pub use foo::*`) into explicit items; use `crate::` absolute imports rather than `super::` relative imports to keep identifiers greppable.
- Write `extend_from_slice` / `memcopy`-based bulk methods instead of per-element loops that trigger multiple reallocations; pre-allocate with the exact `size_hint` before extending.
- Use `for...of` / `for (let i…)` indexed loops in hot JavaScript paths rather than `forEach` or `for...of` with closure overhead; construct AST nodes directly instead of parsing a string expression.
- Consolidate related accessors into a single method (e.g., `worker_configuration_options()`) rather than making callers combine two separate `await?` calls.
- Prefer `fs.rm` / `fs.rmSync` with built-in `maxRetries`/`recursive` options over hand-rolled retry wrappers; use `child_process.spawnSync` instead of shell-based exec to avoid string-escaping hazards.
- Reference config-provided paths (e.g., `distDir`) instead of hardcoding output directory strings like `.next`.

> "Why are we recollecting this into a `Vec`? We can just use the `AutoSet` that `take_collectibles` returns directly." — [PR #94173](https://github.com/vercel/next.js/pull/94173)

> "We can just put the `if` on the match arm as a guard." — [PR #94297](https://github.com/vercel/next.js/pull/94297)

---

## Domain Reviewer

- Treat every public entry-point method as untrusted; enforce authentication, authorization, and input validation inside every Server Action regardless of how the UI gates access.
- Keep side-effect application idempotent and recoverable: effects must be invalidatable and retried through a bounded loop rather than applied at-most-once in an unguarded path.
- Mark APIs whose misuse has serious semantic consequences (e.g., calling `apply()` without the retry loop) as private or `#[doc(hidden)]`; expose only the safe entry-point wrappers publicly.
- Prefer serializability and restorability of turbo-task outputs over convenience; outputs that cannot be restored from the persistent cache force re-execution on warm restart.
- Avoid `unsafe impl NonLocalValue` on types that carry `Vc<T>` (unresolved); gate the safe default on `contains_unresolved_vcs` opt-out so the compiler enforces the storage-safety invariant.
- In documentation and UI, use consistent terminology throughout a single doc; mixing "static shell", "App Shell", and "fallback shell" for the same concept confuses readers.
- When comparing baselines in tooling (e.g., the bundle analyzer), make any two arbitrary snapshots comparable rather than restricting comparison to current-vs-one-baseline.

> "AVOID CALLING THIS UNLESS DEEPLY REQUIRED — Move this into the first line of the doc comment." — [PR #94173](https://github.com/vercel/next.js/pull/94173)

> "We should be able to compare any two arbitrary baselines against each other." — [PR #93521](https://github.com/vercel/next.js/pull/93521)

---

## Educator / Onboarder

- When adding a HACK comment, explain *why* the workaround exists and what the correct long-term fix would look like; a parenthetical like "(retained from before the effect refactor)" helps future readers scope the debt.
- Surface the key usage constraint on the *first line* of a doc comment, not buried at the bottom — reviewers and IDE hover text only see the opening sentence.
- Flag magic numbers with named constants and a comment explaining their origin (e.g., `MAX_HISTORY = 20`, `NEUTRAL_DELTA_THRESHOLD = 4`); do the same for thresholds in heuristics (`> 6` bytes becomes a named constant with rationale).
- When a function name implies mutation but it returns a value, rename it to signal the semantics (`apply_includes` → `glob_includes`); similarly, prefer expressive enum variants over `bool` results for outcome types (`ApplyError` vs bare `bool`).
- Before implementing complex retry or deletion logic by hand, check the standard library; Node's `fs.rmSync` / `fs.rm` already handle `recursive` and `maxRetries`, and Rust's `Allocator::grow` handles in-place arena extension.
- When skipping a test for a browser/environment quirk, encode the *current behavior* in an assertion rather than outright skipping — that way a regression in the tooling is caught automatically.
- Prefer `console.debug()` over silent `catch {}` for recoverable errors in client code; failures that are swallowed silently produce very hard-to-diagnose bug reports.

> "It'd be cool if we could just share these types between the two typescript files, but maybe it's difficult because of the dependency hierarchy." — [PR #93520](https://github.com/vercel/next.js/pull/93520)

> "Use blue to avoid red/green color blindness issues?" — [PR #93521](https://github.com/vercel/next.js/pull/93521)