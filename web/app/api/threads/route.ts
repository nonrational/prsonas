import { NextRequest, NextResponse } from "next/server";
import {
  fetchReviewThreads,
  parseRepoSlug,
  type SortStrategy,
} from "@/lib/github";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_PR_COUNT = 10;
const DEFAULT_PR_COUNT = 5;
const VALID_SORTS: readonly SortStrategy[] = ["updated", "review_activity"];

export async function GET(req: NextRequest) {
  const repoParam = req.nextUrl.searchParams.get("repo");
  if (!repoParam) {
    return NextResponse.json(
      { error: "Missing required `repo` query param (e.g. ?repo=owner/name)" },
      { status: 400 },
    );
  }

  const parsed = parseRepoSlug(repoParam);
  if (!parsed) {
    return NextResponse.json(
      { error: `Could not parse repo: ${repoParam}` },
      { status: 400 },
    );
  }

  const nParam = req.nextUrl.searchParams.get("n");
  const n = Math.min(MAX_PR_COUNT * 2, Math.max(1, Number(nParam) || DEFAULT_PR_COUNT));
  const skipParam = req.nextUrl.searchParams.get("skip");
  const skip = Math.max(0, Number(skipParam) || 0);
  const commentPageParam = req.nextUrl.searchParams.get("commentPage");
  const commentPage = Math.max(1, Number(commentPageParam) || 1);
  const sortParam = req.nextUrl.searchParams.get("sort") as SortStrategy | null;
  const requestedSort: SortStrategy =
    sortParam && VALID_SORTS.includes(sortParam) ? sortParam : "review_activity";

  try {
    const started = Date.now();
    let strategy: SortStrategy = requestedSort;
    let { threads, prContexts, prsScanned, exhausted } = await fetchReviewThreads(
      parsed.owner,
      parsed.repo,
      n,
      skip,
      requestedSort,
      commentPage,
    );

    // If a caller pinned sort=updated and got nothing back (recent merges
    // are template PRs / dependabot / autoland with no review activity),
    // fall back to the repo-level review-comment stream.
    if (
      threads.length === 0 &&
      skip === 0 &&
      requestedSort === "updated"
    ) {
      strategy = "review_activity";
      ({ threads, prContexts, prsScanned, exhausted } = await fetchReviewThreads(
        parsed.owner,
        parsed.repo,
        n,
        skip,
        "review_activity",
        commentPage,
      ));
    }

    const elapsedMs = Date.now() - started;
    return NextResponse.json({
      owner: parsed.owner,
      repo: parsed.repo,
      prCount: n,
      skip,
      commentPage,
      sort: strategy,
      prsScanned,
      exhausted,
      threadCount: threads.length,
      prContexts,
      elapsedMs,
      threads,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = message.includes("rate limit") ? 429 : 502;
    return NextResponse.json({ error: message }, { status });
  }
}
