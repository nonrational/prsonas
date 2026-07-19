import { NextRequest, NextResponse } from "next/server";
import { streamSteeringDoc, type GoodThreadInput } from "@/lib/claude";
import { STREAM_ERROR_MARKER } from "@/lib/streamError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type GenerateBody = {
  threads: GoodThreadInput[];
  repoLabel?: string;
};

export async function POST(req: NextRequest) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { error: "ANTHROPIC_API_KEY is not configured on the server." },
      { status: 503 },
    );
  }

  let body: GenerateBody;
  try {
    body = (await req.json()) as GenerateBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.threads || body.threads.length === 0) {
    return NextResponse.json(
      { error: "Provide at least one thread to generate from." },
      { status: 400 },
    );
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of streamSteeringDoc(body.threads, body.repoLabel)) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        controller.enqueue(encoder.encode(`${STREAM_ERROR_MARKER}${message}\n`));
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
