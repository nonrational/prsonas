---
source_repo: MemPalace/mempalace
generated_at: 2026-06-06T21:16:00.559Z
model: claude-sonnet-4-6
sample_size: 14
prs_covered: 7
distinct_authors: 8
---

# Code Review Steering Doc

## Platform Reviewer

- Prefer `dict.get()` over direct key access in assertion code so `KeyError` doesn't swallow the diagnostic message.
- Gate `sys.stdin.read()` on `not sys.stdin.isatty()` to avoid silent blocking when no pipe is present.
- Use `argparse.add_mutually_exclusive_group()` instead of manual mutual-exclusion checks — it surfaces constraints in `--help` and enforces them at parse time.
- Ensure all exit paths (success, partial failure, unexpected exception) close external resources like database backends, using `try/finally` when a context manager protocol is unavailable.
- Validate inputs before any destructive operations (e.g., archive/rename moves) so a user error bails cleanly rather than leaving state to manually undo.
- Scope database queries to the narrowest filter available (e.g., `parent_drawer_id`) and fall back to broader filters only when the narrower key is absent; never leave a broad filter as the only path when scoped alternatives exist.
- Two-pass large collection fetches: fetch only metadata first to identify matching IDs, then fetch documents for the matched subset only.

> "Could this use the same parent-scoped filter as `_expand_with_neighbors()` when the hit has `parent_drawer_id`, with the legacy `source_file` fallback only when `parent_drawer_id` is absent?" — [PR #1628](https://github.com/MemPalace/mempalace/pull/1628)

> "Two-pass it: `include=['metadatas']` first to identify matching IDs, then a second `col.get(ids=matched_ids, include=['documents', 'metadatas'])` for the matched subset only. This matters because the project's design promise (100% recall, verbatim everything) makes large palaces normal, not exceptional." — [PR #1588](https://github.com/MemPalace/mempalace/pull/1588)

---

## Domain Reviewer

- Treat verbatim, additive storage as inviolable: no miner or enrichment path should silently destroy or overwrite existing data.
- Surface structured recovery state on partial failures — custom exceptions must carry enough context (`archive_path`, `partial_counts`, `failed_collection`) for users and scripts to act without reading logs.
- Return distinct values for "validation refused" vs. "legitimately empty result" from library functions, and map validation refusal to non-zero CLI exit codes so scripts and CI can distinguish them.
- Read configuration (e.g., collection names) from `MempalaceConfig` rather than hardcoding strings, with a regression test that exercises a non-default value end-to-end.
- Pin the failure contract (negative tests) before happy-path tests so the error surface is specified first.
- Do not call `SharedSystemClient.clear_system_cache()` from inside long-running processes; document side-effects that affect process-wide state at the function level.

> "Library still returns `{}` for validation refusal vs. `{name: 0, ...}` for a legitimately empty rebuild — that contract is documented now — and the CLI converts `{}` to `sys.exit(1)`. Two new tests pin both behaviors so the distinction can't silently regress." — [PR #1310](https://github.com/MemPalace/mempalace/pull/1310)

> "`read_slice(candidates[0])` is called with no requested line range, so `parsed.line_start` / `parsed.line_end` (the whole point of 'surgical slice') are dropped on the floor." — [PR #1588](https://github.com/MemPalace/mempalace/pull/1588)

---

## Educator / Onboarder

- When reviewing retry logic, verify the loop bounds before flagging inconsistency — `for attempt in range(3)` with `attempt < 2` yields exactly 2 retries across all three iterations; the guard and the range are coupled.
- Skip platform-specific tests gracefully when the required privilege or capability is absent (e.g., symlink creation on Windows) rather than letting the test fail before reaching product code.
- Add assertions to recovery tests that pin internal layout assumptions (e.g., which ChromaDB segment scope holds document rows) so future repair work fails loudly if the assumption changes.
- When a helper's calling convention is fragile (e.g., placeholder counts must match), refactor to eliminate the convention rather than just documenting it.

> "I initially wondered whether this should use the `VECTOR` segment… A concrete assertion in `test_extract_via_sqlite_returns_all_rows_with_metadata` would make that assumption durable… That would help future repair work avoid accidentally changing this to the wrong segment." — [PR #1310](https://github.com/MemPalace/mempalace/pull/1310)

> "Reading the code on develop, all three handlers use `attempt < 2` … So all three already retry on attempts 0 and 1 (= 2 retries) and give up on attempt 2 (= 3 total tries). The retry counts are consistent — looks like the suggested change to `attempt < 3` was based on a misread of the loop bound." — [PR #1434](https://github.com/MemPalace/mempalace/pull/1434)