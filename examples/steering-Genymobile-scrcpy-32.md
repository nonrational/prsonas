---
source_repo: Genymobile/scrcpy
generated_at: 2026-06-06T20:48:09.624Z
model: claude-sonnet-4-6
sample_size: 32
prs_covered: 5
distinct_authors: 2
---

# Code Review Steering Doc

## Platform Reviewer

- Maintain consistent declaration order within structs, enums, and initializers — when a pattern (e.g., `video_*` before `audio_*`) is established elsewhere in the file, new fields must follow it.
- Keep `#include` directives in alphabetical order; flag any inclusion that breaks the established sort.
- Check return values of methods that can fail; ignoring a boolean return from a state-mutating call is a bug, not a style issue.
- Prefer names that match the documented semantics: method names like `findHighestTrue` are clearer than `findLastTrue` when the Javadoc already uses "highest."
- Ensure inline code comments use terminology consistent with the surrounding codebase (e.g., prefer the project's existing directional metaphors over ad-hoc ones).
- Scope variables as tightly as possible — if a variable is only used in one branch, declare it inside that branch.
- Ensure in-code protocol diagrams match the corresponding documentation (e.g., `doc/develop.md`) in structure and notation.

> "This is not in alphabetical order, should be at L11." — [PR #6816](https://github.com/Genymobile/scrcpy/pull/6816)

> "Above and below, `video_*` is always declared before `audio_*`." — [PR #6769](https://github.com/Genymobile/scrcpy/pull/6769)

---

## Domain Reviewer

- Prefer code clarity over micro-optimizations when the optimization complicates logic: if a predicate can be written without depending on orientation state, keep it that way even if a more explicit form is marginally faster.
- Apply encoder capability constraints lazily — only after an encoding failure — to avoid surprising users (especially on flex displays where pre-constraining sizes would prevent legitimate resizes).
- When retaining error state across retry cycles, reason carefully about which flags are legitimately inherited vs. which would corrupt the reset-reason semantics for downstream consumers.
- Validate algorithm correctness mathematically before reaching for iterative fallbacks; a single-pass approach can be provably sufficient when the codec capability assumptions are monotonic.
- Treat assertions on algorithm invariants (`assert w <= maxWidth`) as documentation of intent — when the invariant can be violated in valid corner cases, replace with an explicit clamp rather than removing the check.

> "The now strategy is almost the same, except that we accept 'downsizing on error' once to apply video encoder size constraints." — [PR #6859](https://github.com/Genymobile/scrcpy/pull/6859)

> "Since `(bestMinor, bestMajor)` is a supported size, we know that at least `bestMinor` is supported, so `newBestMinor >= bestMinor`. Therefore, `newBestMinor == bestMinor`. QED" — [PR #6859](https://github.com/Genymobile/scrcpy/pull/6859)

---

## Educator / Onboarder

- When proposing a refactor (e.g., extracting a local interface to avoid an API-level annotation), acknowledge the suggestion and explain the tradeoff rather than silently rejecting it — "yes, but not necessary" is a complete answer.
- Explain non-obvious control flow changes in comments or the PR thread; a reviewer asking "why was this condition moved?" is a signal the code needs a clearer comment or a commit message that explains the invariant being established.
- When a reviewer's bug report turns out to be partially correct, confirm what they got right and clarify the remaining gap rather than giving a blanket correction.
- Typos in comments (e.g., "constraint" vs. "constrain") are worth fixing; accept spelling suggestions graciously.
- Cosmetic reorderings (method order, field order within a class) are low priority and need not generate additional commits on an already-large PR — flag them but don't block on them.

> "Again this one 😄 My non-native English is leaking." — [PR #6859](https://github.com/Genymobile/scrcpy/pull/6859)

> "It could, but I like that the predicate code does not depend on `landscape`, it's simpler like that." — [PR #6859](https://github.com/Genymobile/scrcpy/pull/6859)