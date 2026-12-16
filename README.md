# prsonas — PR Persona Extractor

The product (**prsonas** / PR Persona Extractor) ingests review-comment threads from a public GitHub repo, lets you keyboard-triage them as good/bad, and asks Claude to distill the "good" set into a code-review steering doc. 

<img width="2528" height="1671" alt="image" src="https://github.com/user-attachments/assets/cf28d365-3cba-4e8c-b190-314b52ec87d4" />

## Problem

Generic AI code reviewers behave like strict linters. They catch syntax and broad best-practice violations, but they miss the tribal knowledge that makes a team's reviews valuable — domain logic, product philosophy, idiomatic patterns, "the way we do things here." That knowledge lives in years of PR review comments and nowhere else.

## Solution

A human-in-the-loop labeling tool that turns those PR comments into a code-review steering doc.

1. Point it at a public GitHub repo. It fetches merged-PR review threads in batches.
2. Keyboard-triage each thread as **good** or **bad** (F/J + arrow keys).
3. Generate a steering markdown file — Claude distills the "good" set into explicit guidelines an AI agent can load into context for future reviews.

The output is a checked-in artifact that captures a team's taste, not a black-box model. See `examples/steering-*.md` for reference outputs from other ecosystems (Rails, Next.js).

Live app lives in `web/` (Next.js 16, App Router). See `web/README` notes in [`CLAUDE.md`](CLAUDE.md) for setup and architecture.

### Example Public Repos

- https://prsonas.vercel.app/r/rails/rails
- https://prsonas.vercel.app/r/nginx/nginx
- https://prsonas.vercel.app/r/vitejs/vite
- https://prsonas.vercel.app/r/Genymobile/scrcpy
