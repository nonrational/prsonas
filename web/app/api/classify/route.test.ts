import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { NextRequest } from "next/server";
import { POST } from "./route";
import type { ClassifiableThread } from "@/lib/classifyThreads";

function stub(body: unknown) {
  return { json: async () => body } as unknown as NextRequest;
}

function thread(threadId: number): ClassifiableThread {
  return { threadId, path: "a.ts", comments: [{ author: "a", body: "x" }] };
}

describe("POST /api/classify", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
  });

  it("returns all-unsure hints with preserved threadIds when no API key is configured", async () => {
    const threads = [thread(1), thread(2)];
    const res = await POST(stub({ threads }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.hints).toHaveLength(2);
    expect(data.hints.every((h: { verdict: string }) => h.verdict === "unsure")).toBe(true);
    expect(data.hints.map((h: { threadId: number }) => h.threadId)).toEqual([1, 2]);
  });

  it("returns 400 for invalid JSON", async () => {
    const badStub = {
      json: async () => {
        throw new SyntaxError("bad");
      },
    } as unknown as NextRequest;
    const res = await POST(badStub);
    expect(res.status).toBe(400);
  });

  it("returns an empty hints array for an empty threads list", async () => {
    const res = await POST(stub({ threads: [] }));
    const data = await res.json();
    expect(data.hints).toEqual([]);
  });

  it("caps hints at MAX_THREADS (100) when more threads are posted", async () => {
    const threads = Array.from({ length: 150 }, (_, i) => thread(i));
    const res = await POST(stub({ threads }));
    const data = await res.json();
    expect(data.hints).toHaveLength(100);
  });

  it("guards a non-array threads field, returning 200 with empty hints", async () => {
    const res = await POST(stub({ threads: "x" }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.hints).toEqual([]);
  });

  it("guards a null body, returning 200 with empty hints", async () => {
    const res = await POST(stub(null));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.hints).toEqual([]);
  });

  it("guards a null item in the threads array, returning 200 with empty hints", async () => {
    const res = await POST(stub({ threads: [null] }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.hints).toEqual([]);
  });
});
