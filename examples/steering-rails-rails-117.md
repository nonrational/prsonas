---
source_repo: rails/rails
generated_at: 2026-06-06T21:01:41.916Z
model: claude-sonnet-4-6
sample_size: 117
prs_covered: 14
distinct_authors: 30
---

# Code Review Steering Doc

## Platform Reviewer

- Use the correct `WARNING:` keyword (not `WARN:`) for Rails guide warning callouts.
- Prefer `unprocessable_content` over `unprocessable_entity` in status codes where it reflects the updated Rack constant.
- Apply consistent spacing in Markdown link definitions — indentation in reference links must be uniform throughout the file.
- Ensure method documentation is complete: when adding a module of new methods, document every method in the set, not just the first.
- Document new `ActiveSupport` instrumentation events in the official instrumentation guide when adding them.
- Qualify new Ractor-related helpers with the `ractor_` prefix to avoid clashing with user-code method names and future upstream Ruby additions.
- Mark internal API modules and their methods with `:nodoc:` before merging.

> "All the build-in adapters for external gems have been deprecated, so we should probably remove this as the list won't list external adapters in the future." — [PR #57101](https://github.com/rails/rails/pull/57101)

> "This new extension should be documented in the guides as well." — [PR #57467](https://github.com/rails/rails/pull/57467)

---

## Domain Reviewer

- Preserve reading order in documentation: introduce the main interface (`perform_now`/`perform_later`) before showing the `deliver_now`/`deliver_later` analogy, so readers encounter concepts in the order they will use them.
- Treat ARIA attributes as the single source of truth for state: style from `aria-pressed`, `aria-current`, and `aria-invalid` directly rather than toggling a parallel CSS class, so visual and accessible state stay in sync in one step.
- Never use `display: none` to hide radio inputs used for keyboard interaction; hide them with a clip-path technique or position-based approach that keeps them reachable by keyboard and screen reader.
- Avoid teaching patterns in tutorial guides that would fail basic accessibility: icon-only star ratings need `fieldset`/`legend` grouping, screen-reader-only text for each star value, and `aria-hidden` on the decorative glyph.
- Don't render "write a review" or other authenticated actions without verifying the user's authentication state at the view level; the controller gate alone is not enough to guide the UX.
- Good headings are a product decision: ask what a user would want to find quickly and name sections specifically ("Shipping options", "Payment method") rather than generically ("Content", "Info").

> "Maybe first list the behaviors and move the 'easy to miss' part to a new sentence?" — [PR #57293](https://github.com/rails/rails/pull/57293)

> "Good headings are as much a product decision as a technical one." — [PR #57293](https://github.com/rails/rails/pull/57293)

---

## Educator / Onboarder

- Introduce new concepts in the order a reader will encounter them: show the simple case first (steps without cursors), then layer on the advanced case (cursors), rather than presenting both at once in a dense combined example.
- When a sentence could be misread, split it: put the list of items after a colon on a new sentence, and let the caveat stand alone. A suggestion with a concrete rewrite is more useful than a label like "confusing."
- Define domain-specific terms inline the first time they appear; don't assume readers know "dwell-to-click" or "author" in a WAI-ARIA context.
- When prose names an acronym (NVDA, Orca) several paragraphs after it was introduced, remind readers what it is: "Screen readers NVDA and Orca…" rather than just "NVDA and Orca…"
- Link text for external references should be self-describing: change "roles supporting name from author" to "roles supporting naming" when "author" is jargon that has not been explained to the reader.
- When showing a problematic code pattern, always pair it with the broken output or failure mode first, then show the fix — readers need to understand *why* the wrong code fails before the correct version makes sense.
- Prefer explicit `unless`/`if` blocks over trailing conditionals for examples in documentation when the trailing form could be misread as passing `nil` to the method.

> "It's a bit unclear from reading the text which problem the following solution solves. Would it help to show an example with problematic code?" — [PR #57293](https://github.com/rails/rails/pull/57293)

> "Before introducing cursors maybe explain how regular steps are executed first?" — [PR #57101](https://github.com/rails/rails/pull/57101)