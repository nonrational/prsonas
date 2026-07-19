// Pure repo-slug parsing, safe to import from client components without
// dragging in the server-only Octokit dependency.

export function parseRepoSlug(input: string): { owner: string; repo: string } | null {
  const trimmed = input.trim();
  const slugMatch = trimmed.match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (slugMatch) return { owner: slugMatch[1], repo: slugMatch[2] };

  try {
    const url = new URL(trimmed);
    if (url.hostname !== "github.com") return null;
    const parts = url.pathname.replace(/^\//, "").split("/");
    if (parts.length < 2) return null;
    const [owner, rawRepo] = parts;
    if (!owner || !rawRepo) return null;
    return { owner, repo: rawRepo.replace(/\.git$/, "") };
  } catch {
    return null;
  }
}
