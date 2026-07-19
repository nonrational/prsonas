import Anthropic from "@anthropic-ai/sdk";
import type { ReviewThread } from "@/lib/github";

let cached: Anthropic | null = null;

function client(): Anthropic {
  if (cached) return cached;
  cached = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return cached;
}

const SYSTEM_PROMPT = `You analyze real pull-request review comments from an engineering team and distill them into a steering document an AI code reviewer can load as instructions to mimic that team's taste.

You will be given a set of review threads the team has marked as exemplary. Each thread contains:
- PR title and number
- File path
- The diff hunk the comment was anchored to
- The full back-and-forth comment thread (author, timestamp, body)

Distill them into a markdown steering document with three persona sections:

## Platform Reviewer
What patterns of feedback show up around adherence to language, framework, or tooling best practices, idiomatic code, and platform conventions? Capture them as actionable principles an AI reviewer could apply.

## Domain Reviewer
What feedback reveals the team's product philosophy, business-logic preferences, or design opinions? These are the *why-we-do-it-this-way* judgments that go beyond syntactic correctness.

## Educator / Onboarder
What feedback explains context, suggests alternatives, or teaches without being dogmatic? Capture the team's voice for guiding newer contributors.

For each section:
1. Lead with 3-7 distilled principles in concise bullet form, each starting with an imperative verb.
2. After the bullet list, include 1-2 short quoted excerpts from the input threads (as > markdown blockquotes), each citing the PR number with a link, that exemplify the section's principles.
3. If a persona has no clear signal in the input, write a single sentence acknowledging the gap. Do not pad.

Constraints:
- Output ONLY the markdown steering doc. No preamble, no explanation, no closing remarks.
- Use direct, concrete language. No filler phrases like "it's important to" or "make sure to".
- Quote authors verbatim; do not invent feedback.
- Start with: # Code Review Steering Doc`;

export type GoodThreadInput = Pick<
  ReviewThread,
  "prNumber" | "prTitle" | "prUrl" | "path" | "diffHunk" | "comments"
>;

function formatThreadsAsUserMessage(threads: GoodThreadInput[], repoLabel?: string): string {
  const header = repoLabel
    ? `These review threads are from ${repoLabel} and were marked as exemplary by the team:\n\n`
    : "These review threads were marked as exemplary by the team:\n\n";

  const body = threads
    .map((t, i) => {
      const commentsBlock = t.comments
        .map(
          (c) =>
            `  - ${c.author} (${new Date(c.createdAt).toISOString().slice(0, 10)}): ${c.body.trim()}`,
        )
        .join("\n");
      return [
        `### Thread ${i + 1} — PR #${t.prNumber}: ${t.prTitle}`,
        `Link: ${t.prUrl}`,
        `File: ${t.path}`,
        "Diff hunk:",
        "```diff",
        t.diffHunk,
        "```",
        "Comments:",
        commentsBlock,
      ].join("\n");
    })
    .join("\n\n");

  return header + body;
}

export async function* streamSteeringDoc(
  threads: GoodThreadInput[],
  repoLabel?: string,
): AsyncGenerator<string> {
  const userMessage = formatThreadsAsUserMessage(threads, repoLabel);

  // Deliberately no prompt caching. The system prompt alone (~450 tokens) is
  // under Sonnet's 2048-token cacheable minimum, and each generation's thread
  // payload is unique — a breakpoint would pay the 25% cache-write premium on
  // every distinct good set, with reads only on a byte-identical regeneration
  // within the 5-minute TTL. Net loss in the expected (one-shot) case.
  const stream = client().messages.stream({
    model: "claude-sonnet-4-6",
    // Deliberate cap, not a model limit: claude-sonnet-4-6 takes 1M input
    // tokens and can emit up to 128K output (per the Models API, 2026-06-09).
    // 4096 bounds the doc to its intended shape — raise it if the format
    // ever grows, but pair that with a stop_reason check: a doc that hits
    // this cap truncates silently (see PROJECT.md backlog).
    max_tokens: 4096,
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: userMessage }],
  });

  for await (const event of stream) {
    if (
      event.type === "content_block_delta" &&
      event.delta.type === "text_delta"
    ) {
      yield event.delta.text;
    }
  }
}
