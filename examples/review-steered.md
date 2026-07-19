# Code Review: rails/rails#35077 — Add `insert_many` to ActiveRecord models

Reviewing the diff that adds `insert`, `insert_all`, `insert_all!`, `upsert`, and `upsert_all` to `ActiveRecord::Persistence`, plus a new `ActiveRecord::InsertAll` class, adapter capability flags, and per-adapter `build_insert_sql` implementations.

---

## Platform Reviewer

### `ActiveRecord::InsertAll` and its `Builder` are internal API — mark them `:nodoc:`

**Rule (steering doc):** *Mark internal API modules and their methods with `:nodoc:` before merging.*

`activerecord/lib/active_record/insert_all.rb` defines `ActiveRecord::InsertAll` and a nested `ActiveRecord::InsertAll::Builder` at the top of the public namespace. Neither class is part of the user-facing API — the public surface is `Persistence#insert_all`/`upsert_all`/etc., which instantiate `InsertAll` internally. Without `:nodoc:`, RDoc will publish:

- `ActiveRecord::InsertAll` (line 236, `class InsertAll`) along with every `attr_reader` (`:model`, `:connection`, `:inserts`, `:on_duplicate`, `:returning`, `:unique_by`) and every public method (`execute`, `keys`, `updatable_columns`, `skip_duplicates?`, `update_duplicates?`).
- `ActiveRecord::InsertAll::Builder` (line 312) and its public methods `into`, `values_list`, `returning`, `conflict_target`, `updatable_columns`.

Two consistency points to call out alongside this:

1. The new adapter hook `build_insert_sql` is correctly marked `:nodoc:` in all four adapters (abstract, MySQL, Postgres, SQLite). Good — match that here.
2. The new `with_yaml_fallback` method on `DatabaseStatements` (`database_statements.rb`:404–414) was moved from `private` to public and gained a `:nodoc:` tag. That is the right call because `InsertAll::Builder#values_list` now reaches across to call it. Worth confirming with a reviewer who knows the adapter conventions that promoting a previously-private helper to public-with-`:nodoc:` is preferred over keeping it private and going through a different seam — but the `:nodoc:` itself is correct.

### Document every method in the new set, not just the headline ones

**Rule (steering doc):** *Ensure method documentation is complete: when adding a module of new methods, document every method in the set, not just the first.*

The five user-facing additions in `persistence.rb` are documented inconsistently:

- `insert` (line 409), `insert_all` (line 466), `insert!` (line 477), `insert_all!` (line 525), `upsert` (line 536), `upsert_all` (line 593) all have YARD-style prose.
- But `insert` (line 409), `insert!` (line 477), and `upsert` (line 536) — the single-record convenience methods — each only carry a one-liner pointing at the bulk version: `See <tt>ActiveRecord::Persistence#insert_all</tt> for documentation.` Three of the six methods in the new set lean entirely on a cross-reference.

This is the pattern the steering doc warns against. At minimum, each single-record method should have a one-line example showing the single-Hash call shape — `Book.insert(name: "Rework", author_id: 1)` — so a reader landing on `insert` from the rdoc index does not have to chase a link to figure out the call signature.

### CHANGELOG entry names methods that don't exist on `ActiveRecord::Persistence` at the level it suggests

The CHANGELOG (`activerecord/CHANGELOG.md`:6) says:

> Add `insert_all`/`insert_all!`/`upsert_all` methods to `ActiveRecord::Persistence`…

The PR actually adds six methods, not three — `insert`, `insert!`, and `upsert` are also new. A user scanning the CHANGELOG for "what shipped" will miss half the surface area. Either list all six, or rephrase as "Add `insert_all` and related bulk-insert methods…" with a sentence noting the single-record convenience wrappers.

### Adapter capability predicates: naming asymmetry

The four new capability predicates added in `abstract_adapter.rb`:387–401 are:

- `supports_insert_returning?`
- `supports_insert_on_duplicate_skip?`
- `supports_insert_on_duplicate_update?`
- `supports_insert_conflict_target?`

In `postgresql_adapter.rb`:158–163 and `sqlite3_adapter.rb`:138–143, a fifth predicate appears — `supports_insert_on_conflict?` — used only as the alias source for the three duplicate/conflict predicates. It is not declared in the abstract adapter and not used by `InsertAll` directly. Either declare it as `false` on the abstract adapter alongside the others for symmetry, or inline the `postgresql_version >= 90500` / `sqlite_version >= "3.24.0"` check into each of the three aliased methods. As written, an adapter author reading `abstract_adapter.rb` would not know `supports_insert_on_conflict?` is part of the contract.

---

## Domain Reviewer

### Reading order in the `insert_all` rdoc: `:returning` is introduced before the reader knows what conflicts look like

**Rule (steering doc):** *Preserve reading order in documentation: introduce the main interface before showing the analogy / advanced form.*

In `persistence.rb`:413–468 (`insert_all`), the doc presents `:returning` before `:unique_by` and before the example. But `insert_all` is "insert and skip duplicates" — the reader's first question is "what counts as a duplicate?" `:unique_by` answers that. `:returning` is the secondary concern (what comes back). Reorder so the doc mirrors the mental model:

1. What the method does and how duplicates are handled (skip).
2. `:unique_by` — how to control what "duplicate" means.
3. `:returning` — what comes back.
4. Example.

The same reordering applies to `upsert_all` (line 540–595).

### Doc for `:unique_by` on `insert_all` describes the wrong default behavior

`persistence.rb`:437–447 says:

> By default, new rows will be skipped if they violate _any_ unique constraint/index.

This is correct for `insert_all` on Postgres/SQLite when no `unique_by` is given — `ON CONFLICT DO NOTHING` with no target does skip on any conflict. But the doc then describes `:unique_by` as letting you "skip rows that would create duplicates according to the given constraint but raise `ActiveRecord::RecordNotUnique` if rows violate other constraints." That is accurate, but a reader comparing it side-by-side with the `upsert_all` doc (which mentions MySQL's behavior — "an upsert will take place if a new record violates _any_ unique constraint") will notice `insert_all` never tells them what happens on MySQL. Given MySQL doesn't support `:unique_by` at all (the connection check raises in `insert_all.rb`:290–292), the `insert_all` doc should call that out the same way `upsert_all` does.

### `:returning` documentation says "Postgres-only" but the capability flag is generic

Every `:returning` doc block (`persistence.rb`:430, 503, 555) reads "(Postgres-only)". The capability is gated by `supports_insert_returning?`, which any future adapter could set to `true` (SQLite ≥ 3.35 supports `RETURNING`, for example — and at the time the SQLite predicate here is added it's `false`, but the door is open). The accurate phrasing is "(only for adapters that support `INSERT ... RETURNING`, currently Postgres)" so the doc doesn't become a lie the day a second adapter flips the flag.

### `insert` / `insert!` / `upsert` accept `unique_by` but `insert!` does not — and the doc doesn't say why

`persistence.rb`:409 — `def insert(attributes, returning: nil, unique_by: nil)`
`persistence.rb`:477 — `def insert!(attributes, returning: nil)` — no `unique_by`
`persistence.rb`:536 — `def upsert(attributes, returning: nil, unique_by: nil)`

This is internally consistent with the bulk forms (`insert_all!` also rejects `unique_by`, because `:raise` mode never reaches a conflict target), but the asymmetry will surprise a reader who learned the API from `insert`/`upsert` and tries `insert!(attrs, unique_by: …)`. The single-record docs all say "See `#insert_all!` for documentation" — that cross-reference is exactly where this asymmetry needs to be flagged, but the `insert_all!` doc at line 481 also doesn't explain it. Add a sentence: "Because `insert_all!` raises on any conflict, it does not accept `:unique_by`."

### Example in `upsert_all` shows behavior that contradicts the surrounding prose

`persistence.rb`:586–591:

```ruby
# Insert multiple records, performing an upsert when records have duplicate ISBNs
# ('Eloquent Ruby' will overwrite 'Rework' because its ISBN is duplicate)
Book.upsert_all([
  { title: 'Rework', author: 'David', isbn: '1' },
  { title: 'Eloquent Ruby', author: 'Russ', isbn: '1' }
],
   unique_by: { columns: %w[ isbn ] })
```

Both records are in the same batch — neither exists in the table yet. The behavior of two same-batch rows with matching conflict keys in `ON CONFLICT DO UPDATE` is database-specific (Postgres raises `ON CONFLICT DO UPDATE command cannot affect row a second time`; SQLite behaves similarly). The example as written would either fail or behave unexpectedly. The intent is clearly "second record wins over first," but that's not what the SQL semantics give you for a single-statement insert. Replace the example with one where the second batch upserts over a row already present in the table.

---

## Educator / Onboarder

### Show the simple case before the advanced one in the `insert_all` rdoc

**Rule (steering doc):** *Introduce new concepts in the order a reader will encounter them: show the simple case first, then layer on the advanced case.*

`persistence.rb`:457–464 jumps straight to an example that already uses explicit `id:` values to demonstrate the skip-on-duplicate behavior. A first-time reader of `insert_all` would benefit from seeing the bare case first ("here is a batch insert with no conflict handling") and then the duplicate-skip case ("and here is what happens when an id collides"). The current single combined example does double duty and reads as "what is this thing for" rather than "how do I use it."

Same pattern in `upsert_all` (line 583–591) — the only example is the upsert-on-ISBN case with `unique_by`. Lead with the simpler primary-key upsert, then layer on `unique_by`.

### Domain terms not defined inline

**Rule (steering doc):** *Define domain-specific terms inline the first time they appear.*

- "upsert" appears in the `upsert` rdoc (`persistence.rb`:529) as "Upserts (inserts-or-creates)". That parenthetical is good — keep it. But the CHANGELOG entry uses "upserting" without a gloss, and the `:unique_by` doc on `upsert_all` (line 562) launches into "For MySQL, an upsert will take place if a new record violates _any_ unique constraint" without ever reminding the reader what an upsert is in this context (update-if-exists vs. insert).
- "conflict target" is the underlying SQL concept behind `:unique_by`, but neither the rdoc nor the `Builder#conflict_target` method explains it. A line in the `:unique_by` doc — "Internally this becomes the `ON CONFLICT (…)` target on Postgres/SQLite" — would close the loop for a reader curious about the generated SQL.

### Prose with a list that should be split

**Rule (steering doc):** *When a sentence could be misread, split it.*

`persistence.rb`:419–420 (and repeated in `insert_all!` at 487–489 and `upsert_all` at 546–548):

> The +attributes+ parameter is an Array of Hashes. These Hashes describe the attributes on the objects that are to be created. All of the Hashes must have same keys.

Three sentences crammed into two. "All of the Hashes must have same keys" — missing "the" — and the constraint is the most important thing the reader needs to remember (it's also enforced with an `ArgumentError` in `insert_all.rb`:333–335). Pull it onto its own line:

> The +attributes+ parameter is an Array of Hashes, where each Hash describes the attributes of one record to be created. All Hashes in the Array must have the same keys.

### Typos and grammar in the new docs

These are the kind of small fixes the Educator persona catches because they trip a first-time reader:

- `persistence.rb`:402 — "Inserts a single record into the databases." Should be "into the database." Same on line 470 and 529.
- `persistence.rb`:438 and 563 — "more than one unique constaint" → "constraint".
- `persistence.rb`:439 — "new records may considered duplicates" → "new records may be considered duplicates". Same on line 564.
- `persistence.rb`:446 — "but you don't except any of your code" → "but you don't expect any of your code".
- `persistence.rb`:492 — "any of the records being inserts would violate" → "any of the records being inserted would violate".
- `persistence.rb`:518 — "beacuse" → "because".

### Show the failure mode before the fix in `insert_all!` doc

**Rule (steering doc):** *When showing a problematic code pattern, always pair it with the broken output or failure mode first, then show the fix.*

`persistence.rb`:512–523 actually does this well: it shows the successful `insert_all!` first, then the case that raises `ActiveRecord::RecordNotUnique`. Good. Worth preserving and applying the same shape to the `insert_all` doc (which currently shows only the silently-skipping case with no comparison to the raising form).

### Link/cross-reference text

The `insert!`, `insert`, and `upsert` docs each say "See `ActiveRecord::Persistence#insert_all` for documentation." The fully qualified form is fine, but the reader is already reading `ActiveRecord::Persistence`. The simpler self-describing form — "See `#insert_all` for full options" — reads better and matches the "self-describing link text" rule from the steering doc.

---

## Summary

The implementation is solid and the diff is well-tested across MySQL/Postgres/SQLite. The bulk of the reviewable surface is the new rdoc on `Persistence` and the unmarked internal `InsertAll` class — which is exactly where the steering doc's rules concentrate. Hitting `:nodoc:` on `InsertAll`/`InsertAll::Builder`, fixing the typos, reordering the options blocks so `:unique_by` precedes `:returning`, splitting the dense intro sentences, and replacing the misleading same-batch upsert example would land this comfortably in line with the rest of Active Record's documentation conventions.
