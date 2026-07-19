import { Octokit } from "@octokit/rest";
import { parseClosingIssueRefs } from "./issueLinks";
import { isBot, prescreenRoot, type PrescreenReason } from "./prescreen";

export { parseRepoSlug } from "./repoSlug";

export type ThreadComment = {
  id: number;
  author: string;
  authorAvatarUrl: string;
  body: string;
  createdAt: string;
  htmlUrl: string;
};

export type ReviewThread = {
  prNumber: number;
  prTitle: string;
  prUrl: string;
  threadId: number;
  path: string;
  diffHunk: string;
  comments: ThreadComment[];
  prescreen?: PrescreenReason | null;
};

export type IssueContext = {
  number: number;
  title: string;
  body: string;
  comments: { author: string; body: string; createdAt: string }[];
};

export type PrContext = {
  prNumber: number;
  body: string;
  linkedIssues: IssueContext[];
};

let cached: Octokit | null = null;

function client(): Octokit {
  if (cached) return cached;
  cached = new Octokit({
    auth: process.env.GITHUB_TOKEN,
    userAgent: "pr-persona-extractor",
  });
  return cached;
}

export type SortStrategy = "updated" | "review_activity";

export type FetchResult = {
  threads: ReviewThread[];
  prContexts: PrContext[];
  prsScanned: number;
  exhausted: boolean;
};

type PrLike = { number: number; title: string; html_url: string };

type ReviewCommentLike = {
  id: number;
  in_reply_to_id?: number;
  path: string;
  diff_hunk?: string;
  body: string;
  created_at: string;
  html_url: string;
  user: { login?: string; avatar_url?: string; type?: string } | null;
};

const MAX_LINKED_ISSUES = 3;
const MAX_ISSUE_COMMENTS = 20;
const PR_BODY_MAX = 4000;
const ISSUE_BODY_MAX = 4000;
const ISSUE_COMMENT_MAX = 1500;

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n…[truncated]`;
}

// Follow same-repo closing keywords (Closes #N / Fixes #N) from the PR body
// into the linked issues' discussion. Public-repo review comments are terse;
// the design conversation usually lives on the issue. Any failure degrades to
// fewer linked issues — context is enrichment, never a fetch blocker.
export async function fetchPrContext(
  gh: Octokit,
  owner: string,
  repo: string,
  pr: { number: number; body?: string | null },
): Promise<PrContext> {
  const body = truncate(pr.body ?? "", PR_BODY_MAX);
  const refs = parseClosingIssueRefs(pr.body).slice(0, MAX_LINKED_ISSUES);
  const linkedIssues: IssueContext[] = [];
  for (const issueNumber of refs) {
    try {
      const [{ data: issue }, { data: comments }] = await Promise.all([
        gh.rest.issues.get({ owner, repo, issue_number: issueNumber }),
        gh.rest.issues.listComments({
          owner,
          repo,
          issue_number: issueNumber,
          per_page: MAX_ISSUE_COMMENTS,
        }),
      ]);
      // issues.get resolves PR numbers too — a closing ref to another PR is
      // not design context, skip it.
      if (issue.pull_request) continue;
      linkedIssues.push({
        number: issueNumber,
        title: issue.title,
        body: truncate(issue.body ?? "", ISSUE_BODY_MAX),
        comments: comments
          .filter((c) => !isBot(c.user))
          .map((c) => ({
            author: c.user?.login ?? "unknown",
            body: truncate(c.body ?? "", ISSUE_COMMENT_MAX),
            createdAt: c.created_at,
          })),
      });
    } catch {
      // 404 (deleted/transferred) or a rate blip — skip this issue
    }
  }
  return { prNumber: pr.number, body, linkedIssues };
}

// Group a PR's review comments by their root (in_reply_to_id ?? id),
// sort each bucket oldest-first, and emit a ReviewThread per root with
// the root comment guaranteed to be at index 0. Callers must pass the
// PR's COMPLETE review-comment list — passing a partial list (e.g. only
// recent replies) will surface a reply at index 0 and lose the
// instigating comment, which is exactly what we're fixing here.
export function buildThreadsForPr(
  pr: PrLike,
  comments: ReviewCommentLike[],
): ReviewThread[] {
  const byRoot = new Map<number, ReviewCommentLike[]>();
  for (const c of comments) {
    const rootId = c.in_reply_to_id ?? c.id;
    const bucket = byRoot.get(rootId) ?? [];
    bucket.push(c);
    byRoot.set(rootId, bucket);
  }

  const threads: ReviewThread[] = [];
  for (const [rootId, bucket] of byRoot) {
    bucket.sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    );
    const root = bucket[0];
    threads.push({
      prNumber: pr.number,
      prTitle: pr.title,
      prUrl: pr.html_url,
      threadId: rootId,
      path: root.path,
      diffHunk: root.diff_hunk ?? "",
      prescreen: prescreenRoot(root.body, root.user),
      comments: bucket.map((c) => ({
        id: c.id,
        author: c.user?.login ?? "unknown",
        authorAvatarUrl: c.user?.avatar_url ?? "",
        body: c.body,
        createdAt: c.created_at,
        htmlUrl: c.html_url,
      })),
    });
  }
  return threads;
}

export async function fetchReviewThreads(
  owner: string,
  repo: string,
  prCount: number,
  skip = 0,
  sort: SortStrategy = "review_activity",
  commentPage = 1,
): Promise<FetchResult> {
  if (sort === "review_activity") {
    return fetchByReviewActivity(owner, repo, prCount, commentPage);
  }
  return fetchByRecentMerges(owner, repo, prCount, skip);
}

async function fetchByRecentMerges(
  owner: string,
  repo: string,
  prCount: number,
  skip: number,
): Promise<FetchResult> {
  const gh = client();
  const need = prCount + skip;
  // Over-fetch to make room for non-merged PRs we'll filter out.
  const perPage = Math.min(100, Math.max(need * 3, 10));
  const { data: pulls } = await gh.rest.pulls.list({
    owner,
    repo,
    state: "closed",
    sort: "updated",
    direction: "desc",
    per_page: perPage,
  });

  const merged = pulls.filter((p) => p.merged_at).slice(skip, skip + prCount);

  const perPr = await Promise.all(
    merged.map(async (pr) => {
      const [{ data: comments }, context] = await Promise.all([
        gh.rest.pulls.listReviewComments({
          owner,
          repo,
          pull_number: pr.number,
          per_page: 100,
        }),
        fetchPrContext(gh, owner, repo, pr),
      ]);
      return { threads: buildThreadsForPr(pr, comments), context };
    }),
  );

  return {
    threads: perPr.flatMap((p) => p.threads),
    prContexts: perPr.map((p) => p.context),
    prsScanned: merged.length,
    exhausted: merged.length === 0,
  };
}

// Pull the repo-level review-comment stream, drop bots, group by PR,
// rank by human-review-comment density. Finds richly-reviewed PRs that
// the recent-merges strategy misses when sort=updated is dominated by
// template / autoland / dependabot PRs with no review activity.
//
// Paginated: each call fetches one page (100 comments) of the repo-wide
// stream. The client increments `commentPage` to walk further back in
// time. We signal exhausted=true when GitHub returns a short page (the
// last one) or no human comments at all. The client also dedupes new
// threads against threads it already has, so PRs that span page
// boundaries don't produce duplicates.
const COMMENTS_PER_PAGE = 100;

async function fetchByReviewActivity(
  owner: string,
  repo: string,
  prCount: number,
  commentPage: number,
): Promise<FetchResult> {
  const gh = client();
  const { data: comments } = await gh.rest.pulls.listReviewCommentsForRepo({
    owner,
    repo,
    sort: "created",
    direction: "desc",
    per_page: COMMENTS_PER_PAGE,
    page: Math.max(1, commentPage),
  });

  const isLastPage = comments.length < COMMENTS_PER_PAGE;
  const human = comments.filter((c) => !isBot(c.user));
  // A page can be 100% bot comments without being the last page — only a
  // short page means we've truly run out, so the client keeps walking back
  // in time past bot-heavy stretches.
  if (human.length === 0) {
    return { threads: [], prContexts: [], prsScanned: 0, exhausted: isLastPage };
  }

  const countByPr = new Map<number, number>();
  for (const c of human) {
    const prNum = Number(c.pull_request_url.split("/").pop());
    if (!Number.isFinite(prNum)) continue;
    countByPr.set(prNum, (countByPr.get(prNum) ?? 0) + 1);
  }

  const topPrNumbers = [...countByPr.entries()]
    .sort(([, a], [, b]) => b - a)
    .slice(0, prCount)
    .map(([n]) => n);

  // Per-PR roundtrip: pulls.get gives us {number,title,html_url}, and
  // listReviewComments returns the COMPLETE comment set for the PR. We
  // can't reuse the repo-wide stream's comments here — that stream only
  // shows the most recent ~100 comments, so a thread whose root lives on
  // an older page would be rendered headless (just "great catch" with no
  // instigating comment). The extra N API calls per page are cheap
  // relative to the 5000/hr authed budget.
  const perPr = await Promise.all(
    topPrNumbers.map(async (prNumber) => {
      const [{ data: pr }, { data: full }] = await Promise.all([
        gh.rest.pulls.get({ owner, repo, pull_number: prNumber }),
        gh.rest.pulls.listReviewComments({
          owner,
          repo,
          pull_number: prNumber,
          per_page: 100,
        }),
      ]);
      const context = await fetchPrContext(gh, owner, repo, pr);
      return { threads: buildThreadsForPr(pr, full), context };
    }),
  );

  return {
    threads: perPr.flatMap((p) => p.threads),
    prContexts: perPr.map((p) => p.context),
    prsScanned: topPrNumbers.length,
    exhausted: isLastPage,
  };
}
