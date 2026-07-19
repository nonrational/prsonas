export type PrescreenReason = "bot" | "suggestion-only" | "single-word" | "nit";

export type CommentUser = { type?: string; login?: string } | null | undefined;

export function isBot(user: CommentUser): boolean {
  if (!user) return false;
  if (user.type === "Bot") return true;
  if (user.login && /\[bot\]$/.test(user.login)) return true;
  return false;
}

// Mechanical-noise screen for a thread's ROOT comment. First match wins.
// Applied to roots only — a terse reply ("done") under a substantive root is
// part of a conversation worth keeping.
export function prescreenRoot(body: string, user: CommentUser): PrescreenReason | null {
  if (isBot(user)) return "bot";
  const trimmed = body.trim();
  if (trimmed.startsWith("```suggestion")) return "suggestion-only";
  if (/^[\w'!.+-]+$/.test(trimmed)) return "single-word";
  if (/^(nit|style)[:,\s]/i.test(trimmed)) return "nit";
  return null;
}
