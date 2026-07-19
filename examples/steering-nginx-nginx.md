---
source_repo: nginx/nginx
generated_at: 2026-06-06T21:20:02.522Z
model: claude-sonnet-4-6
sample_size: 95
prs_covered: 13
distinct_authors: 14
---

# Code Review Steering Doc

## Platform Reviewer

- Declare variables sorted by base type length, then alphabetically; type and name separated by two spaces (including `*`).
- Combine static variable declarations on a single line when they share a type; separate static declarations from auto variables with a blank line.
- Keep 80-character line limit strictly; line-continuation backslashes in preprocessor directives land on column 79.
- Use `/* void */` in empty `for` init clauses; use `/* fall through */` in fallthrough switch cases.
- Place multi-line `if` conditions with `{` on its own line; never combine `if (cond)` and `{` across lines without wrapping the entire condition.
- Avoid combining declaration and initialization for automatic variables; never initialize statics to their zero default.
- Use `/* */ ` comments only — no `/** */` Javadoc style anywhere in the codebase.
- Apply `ngx_` prefix to all non-static helpers; make functions static and local to the translation unit where possible; place functions in the same logical sequence as the fields or call sites they serve.
- Never commit CHANGES/changelog entries alongside code; store them in the PR description for later use.

> "per style, global variable come after function declarations, see https://nginx.org/en/docs/dev/development_guide.html#code_style_files" — [PR #1392](https://github.com/nginx/nginx/pull/1392)

> "Style: Variables are declared sorted by length of a base type, then alphabetically. See https://nginx.org/en/docs/dev/development_guide.html#code_style_variables" — [PR #1361](https://github.com/nginx/nginx/pull/1361)

---

## Domain Reviewer

- Never commit dead code under `if (0)` — either enable the check and own the decision, or remove it entirely.
- Error messages visible to operators must be professional, terse, and syntactically correct; no exclamation marks, no unclosed parentheses, no internal debug phrasing like "oops" or "this is a bug!!!!".
- Functions must not destroy or manage resources they do not own; pool teardown belongs at the call site, not inside a helper (no layering violations).
- Defer expensive or conditional resource allocation until it is certain to be used (e.g. after `ngx_http_send_header()` for HEAD requests); prefer lazy initialization with counter-wrap reseeding over eager init.
- Directives should default to off when opt-in semantics are clearer; a feature enabled by default that requires another directive to be meaningful is counter-intuitive.
- Allow empty-string directive values to restore the default (unset) state, enabling selective override in child blocks — follow the pattern used for certificates and similar fields.
- Validate input completely before merging: a validation function with a known-incomplete TODO must not be merged.
- Eliminate intermediate copies and buffers whenever the data can be written or passed directly; avoid overallocation (e.g. `nelts * (1 + 255)` when actual length is knowable).
- Skip invalid runtime values silently and continue (matching the `ngx_stream_proxy_ssl_name()` idiom) rather than logging an error and aborting.

> "ngx_http_autoindex_error() should not destroy a pool it doesn't manage, that would be a layering violation." — [PR #1311](https://github.com/nginx/nginx/pull/1311)

> "Dead code under if (0) is never executed… Committing if (0) blocks into production nginx code is not acceptable." — [PR #590](https://github.com/nginx/nginx/pull/590)

---

## Educator / Onboarder

- Prefer consolidating initialization logic at the natural call site (lazy init in the handler) rather than a separate init function called at startup; this simplifies the code path and naturally handles counter wrap.
- When adding `#if` guards for SSL library feature detection, verify coverage across all SSL implementations (OpenSSL, BoringSSL/AWS-LC, LibreSSL); use stable control macros like `SSL_CTRL_SET_SIGALGS` rather than version numbers when a function may be absent in forks.
- Keep inline comments short and non-redundant with the commit message; a one-line comment explaining *why* (naming difference, special case) is enough — do not duplicate the commit message body in a block comment.
- Prefer `goto failed` / single error-exit patterns over repetitive `ngx_destroy_pool(); ngx_http_autoindex_error();` sequences; see `eb3fed933` for an example.
- Avoid unnecessary casts: implicit integer promotion handles most arithmetic widening; explicit casts add noise without safety benefit.
- Prefer `ngx_array_push_n()` with pre-allocated capacity from `ngx_array_create()` over per-element `ngx_array_push()` inside a loop; no NULL check is needed for individual pushes when capacity was pre-reserved.
- GitHub Actions workflows should guard execution with `if: ${{ github.repository == 'nginx/nginx' }}` to prevent unintended runs in forks; prefer GitHub App tokens over long-lived PATs for automation secrets.

> "I wonder if you can avoid `counter_buf`, siphash'ing directly from `counter`" — [PR #1392](https://github.com/nginx/nginx/pull/1392)

> "I dislike overallocation here; a typical ALPN token is short enough. I suggest to use allocation size based on a calculated length" — [PR #1109](https://github.com/nginx/nginx/pull/1109)