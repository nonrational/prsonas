import { NextRequest, NextResponse } from "next/server";
import { classifyThreads, type ClassifiableThread } from "@/lib/classifyThreads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_THREADS = 100;

type ClassifyBody = { threads: ClassifiableThread[] };

export async function POST(req: NextRequest) {
  let body: ClassifyBody;
  try {
    body = (await req.json()) as ClassifyBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const raw = Array.isArray(body?.threads) ? body.threads : [];
  const threads = raw
    .filter(
      (t): t is ClassifiableThread =>
        typeof t === "object" && t !== null && typeof (t as ClassifiableThread).threadId === "number",
    )
    .slice(0, MAX_THREADS);
  if (threads.length === 0) return NextResponse.json({ hints: [] });
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({
      hints: threads.map((t) => ({
        threadId: t.threadId,
        verdict: "unsure" as const,
        rationale: "classifier not configured",
      })),
    });
  }
  const hints = await classifyThreads(threads);
  return NextResponse.json({ hints });
}
