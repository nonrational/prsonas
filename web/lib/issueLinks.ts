// GitHub's closing keywords (close/closes/closed, fix/fixes/fixed,
// resolve/resolves/resolved) followed by a same-repo #N reference.
// Cross-repo (owner/repo#N) and URL forms are deliberately not matched.
// https://docs.github.com/en/issues/tracking-your-work-with-issues/linking-a-pull-request-to-an-issue
const CLOSING_REF = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)/gi;

export function parseClosingIssueRefs(prBody: string | null | undefined): number[] {
  if (!prBody) return [];
  const refs = new Set<number>();
  for (const match of prBody.matchAll(CLOSING_REF)) {
    refs.add(Number(match[1]));
  }
  return [...refs];
}
