import Anthropic from "@anthropic-ai/sdk";

export type HintVerdict = "likelyGood" | "likelyBad" | "unsure";

export type ThreadHint = {
  threadId: number;
  verdict: HintVerdict;
  rationale: string;
};

export type ClassifiableThread = {
  threadId: number;
  path: string;
  comments: { author: string; body: string }[];
};

const CLASSIFY_MODEL = "claude-haiku-4-5";
const BATCH_SIZE = 20;
const COMMENT_PREVIEW = 800;
const MAX_COMMENTS_PER_THREAD = 3;

const SYSTEM = `You pre-screen pull-request review threads for a curation tool. For each thread, judge whether it is a strong example of substantive human code-review feedback worth distilling into a team's review style guide.

- "likelyGood": substantive reasoning — explains a problem, weighs alternatives, teaches context, or reveals a team convention.
- "likelyBad": mechanical or empty — bare diff suggestions, one-liners (lgtm / done / ditto), pleasantries, off-topic chatter.
- "unsure": anything in between.

Return ONLY a JSON array, one object per input thread, in this exact shape:
[{"threadId": 123, "verdict": "likelyGood", "rationale": "one short sentence"}]`;

function unsureAll(threads: ClassifiableThread[], rationale: string): ThreadHint[] {
  return threads.map((t) => ({ threadId: t.threadId, verdict: "unsure" as const, rationale }));
}

// Exported for tests. Tolerates fenced output and partial coverage; anything
// missing or malformed degrades to "unsure" — hints must never block triage.
export function parseHints(raw: string, expected: ClassifiableThread[]): ThreadHint[] {
  const stripped = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    return unsureAll(expected, "classifier returned unparseable output");
  }
  const byId = new Map<number, ThreadHint>();
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) continue;
      const { threadId, verdict, rationale } = item as Record<string, unknown>;
      if (typeof threadId !== "number") continue;
      if (verdict !== "likelyGood" && verdict !== "likelyBad" && verdict !== "unsure") continue;
      byId.set(threadId, {
        threadId,
        verdict,
        rationale: typeof rationale === "string" ? rationale : "",
      });
    }
  }
  return expected.map(
    (t) =>
      byId.get(t.threadId) ?? {
        threadId: t.threadId,
        verdict: "unsure" as const,
        rationale: "no verdict returned",
      },
  );
}

function formatBatch(threads: ClassifiableThread[]): string {
  return threads
    .map((t) => {
      const comments = t.comments
        .slice(0, MAX_COMMENTS_PER_THREAD)
        .map((c) => `${c.author}: ${c.body.slice(0, COMMENT_PREVIEW)}`)
        .join("\n");
      return `threadId ${t.threadId} (${t.path}):\n${comments}`;
    })
    .join("\n\n");
}

let cached: Anthropic | null = null;
function client(): Anthropic {
  if (cached) return cached;
  cached = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return cached;
}

export async function classifyThreads(threads: ClassifiableThread[]): Promise<ThreadHint[]> {
  const hints: ThreadHint[] = [];
  for (let i = 0; i < threads.length; i += BATCH_SIZE) {
    const batch = threads.slice(i, i + BATCH_SIZE);
    try {
      const res = await client().messages.create({
        model: CLASSIFY_MODEL,
        max_tokens: 2000,
        system: SYSTEM,
        messages: [{ role: "user", content: formatBatch(batch) }],
      });
      const text = res.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
      hints.push(...parseHints(text, batch));
    } catch {
      hints.push(...unsureAll(batch, "classifier unavailable"));
    }
  }
  return hints;
}
