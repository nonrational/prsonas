# prsonas — PR Persona Extractor

The product (**prsonas** / PR Persona Extractor) ingests review-comment threads from a public GitHub repo, lets you keyboard-triage them as good/bad, and asks Claude to distill the "good" set into a code-review steering doc.

Work tracker is [`../PROJECT.md`](../PROJECT.md). Repo orientation for future Claude sessions is [`../CLAUDE.md`](../CLAUDE.md).

## Prereqs

- Node 22+ (repo pins 26.2.0 via `.tool-versions`)
- pnpm

## Setup

```bash
pnpm install
cp .env.example .env.local
# fill in GITHUB_TOKEN and ANTHROPIC_API_KEY
```

- `GITHUB_TOKEN` — any classic or fine-grained token with `public_repo` scope. Raises the rate limit from 60/hr to 5k/hr.
- `ANTHROPIC_API_KEY` — used by `/api/generate` to stream `claude-sonnet-4-6`.

## Run

```bash
pnpm dev      # http://localhost:3000
pnpm build    # production build + type check
pnpm start    # serve the production build
pnpm lint
pnpm test:e2e # Playwright; needs both env vars set
```

## Demo flow

1. Open `http://localhost:3000`. The form is pre-filled with `https://github.com/puma/puma`.
2. Hit Submit (or visit `/r/puma/puma` directly).
3. Triage with **F** = bad, **J** = good (arrow keys also work). The counter bar tracks `good N / 10` — Generate unlocks at 10.
4. Hit Generate. The streamed steering doc renders in-place; download as `.md`.

The app fetches by review-comment density (`sort=review_activity`), so the first batch lands on the highest-engagement PRs even when the recent-merges feed is dominated by template/dependabot PRs. Swap to `?sort=updated` on the URL to force the recent-merges strategy instead.

## Deploy

Vercel. Set the project's **Root Directory** to `web/`. Add `GITHUB_TOKEN` and `ANTHROPIC_API_KEY` in the dashboard.
