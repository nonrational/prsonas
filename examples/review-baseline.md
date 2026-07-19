# Review: Add `insert_all` / `insert_all!` / `upsert_all` to ActiveRecord (#35077)

Nice addition. The API mirrors `update_all` / `delete_all` cleanly, the per-adapter capability flags are a sensible abstraction, and the test matrix actually exercises the cross-adapter feature gaps (skip vs. update vs. conflict-target vs. partial-index). Below is what I'd push back on before merging.

---

## Correctness

### `insert_all.rb` — `:returning` default and `[]` handling are inconsistent

In `InsertAll#initialize`:

```ruby
@returning = (connection.supports_insert_returning? ? primary_keys : false) if @returning.nil?
@returning = false if @returning == []
```

Then in `ensure_valid_options_for_connection!`:

```ruby
if returning && !connection.supports_insert_returning?
  raise ArgumentError, "#{connection.class} does not support :returning"
end
```

Two problems:

1. A caller on MySQL who explicitly passes `returning: false` will fall through fine (it's falsy), but a caller who passes `returning: []` will *also* be silently rewritten to `false` — even though `[]` is documented as "return nothing" in the test (`test_insert_all_returns_nothing_if_returning_is_empty`). That coercion happens *before* the support check, which means `returning: []` on MySQL won't raise either. That's probably what you want, but then `returning: false` and `returning: []` should be handled uniformly — pick one and document it. Right now `returning: false` on MySQL silently no-ops, while `returning: ["id"]` on MySQL raises `ArgumentError`. Fine, but worth a comment.
2. The argument check should probably accept `returning: false` as "user opted out" even when the adapter *does* support returning — which it does, since `false` is falsy. Good. But the error message `"#{connection.class} does not support :returning"` is a little misleading when the user passed a truthy value to MySQL — they'll wonder if `:returning` itself isn't a known option. Consider `"the #{connection.adapter_name} adapter does not support the :returning option"`.

### `insert_all.rb` — `unique_by` accepted on MySQL silently does nothing

`ensure_valid_options_for_connection!` raises if `unique_by && !connection.supports_insert_conflict_target?` — good. But the `upsert` / `upsert_all` docstring on the model says "(Postgres and SQLite only)" for `:unique_by` and then describes MySQL behavior in the same block. A user reading just that block on MySQL is going to try `unique_by:` and hit the raise. That's the right behavior, but the doc could state it more bluntly: "On MySQL, `:unique_by` is not supported and will raise."

### `insert_all.rb` — `on_duplicate == :update && updatable_columns.empty?` silently downgrades to `:skip`

```ruby
@on_duplicate = :skip if @on_duplicate == :update && updatable_columns.empty?
```

This is surprising. If I called `upsert_all` and every column I provided is either a primary key or a `readonly_attribute`, my upsert silently becomes a skip. That's almost certainly not what the caller intended — they explicitly asked to update on conflict. Two reasonable behaviors here, both better than the current silent downgrade:

- Raise: "no updatable columns; everything you supplied is either a primary key or readonly".
- Generate `ON DUPLICATE KEY UPDATE id=id` (a true no-op upsert that still reports a duplicate-key match, which differs from a skip in MySQL's affected-row counts).

The current implementation also breaks the principle of least surprise on Postgres/SQLite: a user passes `update_duplicates`, the adapter happily emits `ON CONFLICT … DO NOTHING`, and `RETURNING` returns nothing for the conflicting row — same row count, different semantics, no warning.

### `insert_all.rb` / `with_yaml_fallback` move

The PR moves `with_yaml_fallback` from `private` to public (with `# :nodoc:`) in `DatabaseStatements`. Reasonable — `InsertAll::Builder` needs to call it through the connection. But:

- The original lived under `private` for a reason. Marking it `:nodoc:` doesn't actually prevent third-party adapters from depending on it. If you want this to be a real internal API, mention "intended for Active Record internals; do not call from application code" in the comment.
- More importantly: the existing call site (the fixtures code) was a private call inside the same class. Now that it's public, please make sure no other internal call site that was relying on `private` semantics has changed visibility implications. (I think there aren't any here, but worth a quick scan.)

### `abstract_mysql_adapter.rb` — `any_column` for skip path is fragile

```ruby
if insert.skip_duplicates?
  any_column = quote_column_name(insert.model.columns.first.name)
  sql << " ON DUPLICATE KEY UPDATE #{any_column}=#{any_column}"
```

Using `model.columns.first.name` works, but it depends on column ordering from the schema cache, which is technically stable but feels accidental. If the first column is a generated column or has any weird semantics (in newer MySQL, generated columns can't appear on the LHS of `ON DUPLICATE KEY UPDATE`), this will blow up. The conventional pattern is to use the primary key (`insert.model.primary_key`) which is guaranteed to exist for an AR model and is safe on both sides. Worth changing to something like:

```ruby
no_op_column = quote_column_name(insert.model.primary_key)
sql << " ON DUPLICATE KEY UPDATE #{no_op_column}=#{no_op_column}"
```

For composite PKs this would need `Array.wrap`, but the rest of the class already assumes a scalar PK in many places.

### `insert_all.rb` — `keys` derivation only looks at the first row

```ruby
def keys
  inserts.present? ? inserts.first.keys.map(&:to_s) : []
end
```

Then in `Builder#values_list`:

```ruby
attributes = attributes.stringify_keys
unless attributes.keys.to_set == keys
  raise ArgumentError, "All objects being inserted must have the same keys"
end
```

This catches mismatches, but the `keys` source uses the first row's `.keys` order *and* its symbol/string mix unstringified. Most callers will pass symbol-keyed hashes; `keys.map(&:to_s)` is fine for column-name output. But the validation compares stringified-attribute-keys against an unstringified-first-row `keys` set:

- `keys` returns strings (`.map(&:to_s)`).
- `attributes.keys.to_set` after `stringify_keys` also returns strings.
- First-row `keys` is *not* stringified before being put in `keys` until you call `.map(&:to_s)`.

So `keys` (the method) returns strings, but it's also being compared against the *first* row's keys after stringification by `stringify_keys`. That works. But: if the first row has nil-valued keys missing and later rows have them present, the validation will catch it as an error — even though many users would expect `insert_all` to fill missing keys with `DEFAULT`. That's a reasonable design choice (force uniform keys), but it's worth a sentence in the docstring: "All hashes must include the same set of keys; pass an explicit `nil` to use the column default."

### `insert_all.rb` — `Builder#values_list` rebuilds column metadata per call

```ruby
def values_list
  columns = connection.schema_cache.columns_hash(model.table_name)
  keys = insert_all.keys.to_set
  types = keys.map { |key| [ key, connection.lookup_cast_type_from_column(columns[key]) ] }.to_h
  ...
```

If `keys` contains a name that isn't an actual column (typo, virtual attribute), `columns[key]` is `nil` and `lookup_cast_type_from_column(nil)` will either crash or return a Value type — depending on the adapter. The user gets a confusing error instead of "unknown attribute :foo for Book". A defensive check would help:

```ruby
keys.each do |key|
  raise ArgumentError, "Unknown column: #{key}" unless columns.key?(key)
end
```

### `insert_all.rb` — empty `inserts` shortcut returns a wrong-arity `Result`

```ruby
def execute
  if inserts.present?
    connection.exec_query to_sql, "Bulk Insert"
  else
    ActiveRecord::Result.new([], [])
  end
end
```

`Result.new([], [])` is "no columns, no rows", which is fine for `insert_all`'s typical use. But when the caller passed `returning: %w[ id name ]`, they get back a `Result` whose `columns` is `[]` instead of `["id", "name"]`. Callers iterating `result.columns` then doing per-column lookups will see surprising behavior on the empty case. Lower priority — most callers will check `inserts.empty?` themselves — but the more honest empty result would be `Result.new(Array(returning), [])`.

---

## Tests

The test file is solid; the `skip unless supports_…` pattern is the right way to handle this. A few additions worth making:

- **`test_insert_all` uses `insert_all!`** — the method-naming-vs-method-called mismatch is confusing. Either rename `test_insert_all` to `test_insert_all_bang` or have it actually call `insert_all`. Both methods should be exercised because their `on_duplicate:` semantics differ.
- **No test that `insert_all` (non-bang) skips duplicates silently.** `test_insert_all_can_skip_duplicate_records` confirms count doesn't change, but doesn't confirm the *non-duplicate* rows in the same batch *did* get inserted. Add a mixed batch.
- **No test for `:returning` with multiple rows.** All the `returning:` tests insert a single row. Confirm the column ordering and row count are right for, say, three rows on Postgres.
- **No coverage of MySQL's "any unique constraint triggers upsert" behavior.** Worth at least one MySQL-flagged test that demonstrates `upsert_all` against a non-primary-key unique index without `unique_by`.
- **`test_upsert_all_does_not_perform_an_upsert_if_a_partial_index_doesnt_apply`** — the assertion (`assert_equal ["Out of the Silent Planet", "Perelandra"]`) is correct, but the test name reads inside-out. Something like `test_upsert_all_treats_rows_outside_partial_index_as_new` would be easier to scan.
- **No test for `attr_readonly` with `insert_all`** (non-upsert). The current readonly test only covers `upsert_all`. The readonly column should be *insertable* on plain insert; confirm that.
- **No test that the `ArgumentError` raises** when keys differ between rows. The code has it; the test suite should pin it.

### `instrumentation_test.rb` changes

The change from `name:` to `format:` is presumably because adding the unique index on `(author_id, name)` (schema.rb diff) caused the test fixtures `"test book"` + `"new name"` to start colliding with other rows. That's fine. But:

- The test should probably keep using `name:` and use a name unlikely to collide, OR the test should be made independent of the unique constraint by using a random suffix. Switching to `format:` works around the issue but changes what the test was actually verifying (it was testing instrumentation; the column doesn't matter, so this is OK, but the *reason* for the change should be in a comment or commit message so a future reader doesn't undo it).

### `schema.rb` changes

Adding `t.datetime :published_on` on `books` while the docstring examples use `Date`-typed `published_on` is a small inconsistency. Either column is fine for the partial-index test (`published_on IS NOT NULL`), but `datetime` is heavier than needed. Lean toward `t.date :published_on`.

---

## Documentation

### Typos and grammar in docstrings (these will land in the Rails API docs)

- `insert_all` doc: "new records may considered duplicates" → "may **be** considered duplicates". Appears twice (once in `insert_all`, once in `upsert_all`).
- `insert_all` doc: "but you don't except any of your code" → "don't **expect**".
- `insert_all` doc: "constaint" → "**constraint**". Same typo in the PR description.
- `insert_all` doc: "Inserts a single record into the databases" → "the **database**" (singular). Appears three times (insert, insert!, upsert).
- `insert_all!` doc: "any of the records being inserts would violate" → "being **inserted** would violate".
- `insert_all!` doc: "beacuse" → "**because**" (in the example comment).
- CHANGELOG: "for Sqlite (3.24+)" — Rails convention elsewhere is "SQLite".

### Doc cross-references

The short methods (`insert`, `insert!`, `upsert`) all say "See `ActiveRecord::Persistence#insert_all` for documentation." But `Persistence` is a module included into models, so the runtime method lookup is on the *class* (e.g., `Book.insert_all`), not the instance. The `#` sigil is technically wrong here — `::` would be more accurate for a class-level method. Minor, but the rest of the AR docs are pretty consistent about this.

### CHANGELOG entry omits `insert` / `insert!` / `upsert`

The entry only mentions `insert_all`/`insert_all!`/`upsert_all`, but the PR also adds the singular `insert`, `insert!`, and `upsert`. Worth listing them — at minimum, a user grepping the CHANGELOG for "upsert" won't find the singular form documented.

---

## Naming

- The PR title says "Add `insert_many`" but no `insert_many` method exists — they're all `_all`. Title is stale; not a blocker but worth fixing before merge for searchability.
- `InsertAll::Builder` is fine, but `Builder` is overloaded inside Rails. Consider `InsertAll::Statement` or scoping the constant if you're worried about confusion. Lowest priority.

---

## Smaller things

- `insert_all.rb` line 36ish — two blank lines between `primary_keys` and the nested `Builder` class. Minor style nit.
- `insert_all.rb` — `delegate :skip_duplicates?, :update_duplicates?, to: :insert_all` inside `Builder`, but the delegated-to attribute is read via `attr_reader :insert_all` declared below in `private`. `delegate` uses `send`, so it works, but it crosses a visibility boundary that's worth a comment.
- `with_yaml_fallback` move — the comment is identical in both locations after the move; consider tightening the comment now that it's a public-ish (`:nodoc:`) helper rather than an internal fixtures-only one.
- `abstract_adapter.rb#build_insert_sql` — the error message reads "should define `build_insert_sql` to implement adapter-specific logic for handling duplicates during INSERT". The default implementation *does* define it; what it doesn't implement is the duplicate-handling branches. Reword: `"#{self.class} should override `build_insert_sql` to implement adapter-specific logic for handling duplicates"`.
- `helper.rb` refactor — collapsing six `def supports_X?` methods into a loop is nice, but it loses the ability to find `supports_savepoints?` via grep with a `def` prefix. Trivial. Either accept that or leave a comment listing the methods.

---

## Summary

Solid feature, clean adapter abstraction, real tests. Block on:

1. The silent `:update` → `:skip` downgrade in `InsertAll#initialize`.
2. The fragile `model.columns.first` choice for MySQL's no-op `ON DUPLICATE KEY UPDATE`.
3. The CHANGELOG / PR title not mentioning the singular methods.
4. The docstring typos (they ship to the public Rails API docs).

Everything else is preference or polish.
