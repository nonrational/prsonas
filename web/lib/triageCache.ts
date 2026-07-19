import type { ReviewThread, SortStrategy } from "@/lib/github";

const CACHE_PREFIX = "triage-cache:";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const CACHE_VERSION = 2;

export type CachedQueue = {
  threads: ReviewThread[];
  prsFetched: number;
  commentPage: number;
  sort: SortStrategy;
  exhausted: boolean;
};

type CacheEnvelope = {
  v: number;
  ts: number;
} & CachedQueue;

function cacheKey(owner: string, repo: string): string {
  return `${CACHE_PREFIX}${owner}/${repo}`;
}

export function readCache(owner: string, repo: string): CachedQueue | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(cacheKey(owner, repo));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEnvelope;
    if (parsed.v !== CACHE_VERSION) return null;
    if (Date.now() - parsed.ts > CACHE_TTL_MS) return null;
    return {
      threads: parsed.threads,
      prsFetched: parsed.prsFetched,
      commentPage: parsed.commentPage,
      sort: parsed.sort,
      exhausted: parsed.exhausted,
    };
  } catch {
    return null;
  }
}

export function writeCache(
  owner: string,
  repo: string,
  queue: CachedQueue,
): void {
  if (typeof window === "undefined") return;
  try {
    const envelope: CacheEnvelope = {
      v: CACHE_VERSION,
      ts: Date.now(),
      ...queue,
    };
    window.localStorage.setItem(cacheKey(owner, repo), JSON.stringify(envelope));
  } catch {
    // ignore quota / serialization errors — cache is a perf optimization
  }
}

export function clearCache(owner: string, repo: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(cacheKey(owner, repo));
  } catch {
    // ignore
  }
}
