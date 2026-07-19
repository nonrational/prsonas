---
source_repo: rails/rails
generated_at: 2026-06-06T07:32:12.401Z
model: claude-sonnet-4-6
sample_size: 47
prs_covered: 13
distinct_authors: 21
---

# Code Review Steering Doc

## Platform Reviewer

- Use the correct Rails guide directive spelling exactly: `WARNING:` not `WARN:`, `NOTE:` not `NOTE `, etc. — mismatches silently fail to render.
- Memoize values accessed on hot paths (e.g., symbol conversion from config) rather than computing them on every call.
- Scope rescued exceptions to the narrowest set of error types that represent the actual failure condition; rescuing bare `=> error` in framework internals hides developer mistakes.
- Prefer non-mutating methods over bang variants when the mutation would leave a memoized `nil` on mismatch (e.g., `sub` over `sub!`).
- Qualify extension method names to avoid clashing with user-defined methods and future upstream Ruby additions (e.g., `ractor_make_shareable` rather than a bare `make_shareable`).
- Keep CHANGELOG entries focused on the user-facing change; omit implementation details about which internal method was changed or why.
- Match section headings to the established convention used elsewhere in the same guide (e.g., "Setup" not "Set Up").

> "We should not add implementation details to the changelog entry. It is for users, not implementers."
> — [PR #57469](https://github.com/rails/rails/pull/57469)

> "Not the end of the world, but can we avoid calling `to_sym` on every access? Maybe just a memoize pattern?"
> — [PR #57570](https://github.com/rails/rails/pull/57570)

---

## Domain Reviewer

- Introduce the primary API surface before showing derived or integrated interfaces — readers should see `perform_later` / `perform_now` before `deliver_later` / `deliver_now`.
- Prefer `enqueue_after_transaction_commit` as the portable, recommended pattern for transactional safety rather than relying on Solid Queue sharing the application database.
- Preserve existing behavioral contracts when introducing optimizations: `becomes` always returned a new object, so an early return must still return a clone, not `self`.
- Keep behavior changes out of large refactoring PRs; when a fix lacks dedicated tests and the right design is still being debated, pull it out and file a follow-up.
- Avoid linking to deprecated or soon-to-be-removed API surface in documentation (e.g., built-in adapters for external gems that have been deprecated).
- Content that is universally applicable (e.g., queue naming by latency) should live in a shared section rather than be buried inside a backend-specific subsection.
- Use `NOTE` for genuinely surprising constraints and `TIP` for optional, additive advice; the distinction matters to readers scanning the guide.

> "I think we should treat `#reject` as a halt signal… I'v better use `catch ... throw` here."
> — [PR #50979](https://github.com/rails/rails/pull/50979) (accepted: pull the fix out, do it properly in a follow-up)

> "I think this is a better behavior as well, it was just not clear."
> — [PR #57004](https://github.com/rails/rails/pull/57004)

---

## Educator / Onboarder

- Show the simplest example first, then layer in complexity: introduce steps without cursors before introducing cursors; show `perform_later` before `set(wait:)` variants.
- When a concept list becomes three or more items, switch from prose to a numbered or bulleted list so readers can scan — "Would it be clearer if we describe the types in a list?"
- Anchor abstract explanations in a concrete use case: describe *who* would use a feature and *why* before explaining *how* it works.
- Prefer a code example over prose to illustrate a "gotcha" — readers grasp browser behavior around multi-select much faster from rendered HTML than from a description.
- When inline prose and a code example cover the same concept, collapse the redundancy by folding clarifying notes into code comments rather than repeating them before and after the block.
- Use consistent terminology throughout a guide: if the guide calls it "the error reporter," don't switch to `ErrorReporter` (CamelCase) in a heading mid-document.
- Add a comment inside complex code examples pointing readers to the specific thing they should notice.

> "This is the first time the `perform_now` and `perform_later` interfaces are introduced, and it happens immediately after showing an example of `deliver_now` and `deliver_later`, and without prepping them for the difference. I think the mailer example should come after first introducing the main interface methods."
> — [PR #57101](https://github.com/rails/rails/pull/57101)

> "I think it would be even better if we could have a more specific use-case here, so that if this section is read cold, it's really obvious what problem the functionality is trying to solve."
> — [PR #55061](https://github.com/rails/rails/pull/55061)