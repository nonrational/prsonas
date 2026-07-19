"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BookOpen, Bot, Compass, Heart, Wrench } from "lucide-react";
import { TriageView } from "@/components/TriageView";
import { GenerationView } from "@/components/GenerationView";
import type { ReviewThread, SortStrategy } from "@/lib/github";
import { parseRepoSlug } from "@/lib/repoSlug";
import { readCache, writeCache } from "@/lib/triageCache";

type TriageState = {
  owner: string;
  repo: string;
  threads: ReviewThread[];
  prsFetched: number;
  // For sort=review_activity, the page of the repo-wide review-comment
  // stream we most recently consumed. loadMore increments and refetches.
  // Unused for sort=updated (which paginates via prsFetched/skip).
  commentPage: number;
  isLoadingMore: boolean;
  exhausted: boolean;
  sort: SortStrategy;
};

type Phase =
  | { kind: "landing" }
  | { kind: "loading"; repoLabel: string }
  | { kind: "triaging"; state: TriageState }
  | {
      kind: "generating";
      state: TriageState;
      good: ReviewThread[];
    }
  | { kind: "error"; message: string };

type ApiResponse = {
  owner?: string;
  repo?: string;
  threadCount?: number;
  threads?: ReviewThread[];
  prsScanned?: number;
  commentPage?: number;
  exhausted?: boolean;
  sort?: SortStrategy;
  error?: string;
};

const DEFAULT_REPO = "https://github.com/puma/puma";
const INITIAL_BATCH = 5;

function nextBatchSize(alreadyFetched: number): number {
  if (alreadyFetched < INITIAL_BATCH) return INITIAL_BATCH;
  if (alreadyFetched < 15) return 10;
  return 20;
}

type Props = {
  initialRepo?: string;
};

export function LandingExperience({ initialRepo }: Props = {}) {
  const router = useRouter();
  // Initial state must match between server and client. The cache lives in
  // localStorage (client-only), so it's read in the auto-submit effect below
  // rather than the useState initializer — otherwise warm cache + SSR causes
  // a hydration mismatch (server renders landing/loading, client jumps
  // straight to triaging).
  const [phase, setPhase] = useState<Phase>(() =>
    initialRepo
      ? { kind: "loading", repoLabel: friendlyRepoLabel(initialRepo) }
      : { kind: "landing" },
  );
  const [url, setUrl] = useState(initialRepo ?? DEFAULT_REPO);

  // Synchronous lock so concurrent prefetch triggers don't double-fire.
  const fetchingRef = useRef(false);
  const stateRef = useRef<TriageState | null>(null);
  const autoSubmittedRef = useRef(false);

  function setTriageState(updater: (prev: TriageState) => TriageState) {
    setPhase((prev) => {
      if (prev.kind === "triaging") {
        const next = updater(prev.state);
        stateRef.current = next;
        return { ...prev, state: next };
      }
      if (prev.kind === "generating") {
        const next = updater(prev.state);
        stateRef.current = next;
        return { ...prev, state: next };
      }
      return prev;
    });
  }

  const submit = useCallback(
    async (input: string, source: "user" | "auto" = "user") => {
      const trimmed = input.trim();
      if (!trimmed) {
        setPhase({ kind: "error", message: "Enter a GitHub repo URL or owner/name slug." });
        return;
      }
      const repoLabel = friendlyRepoLabel(trimmed);
      setPhase({ kind: "loading", repoLabel });

      try {
        const res = await fetch(
          `/api/threads?repo=${encodeURIComponent(trimmed)}&n=${INITIAL_BATCH}`,
          { cache: "no-store" },
        );
        const data = (await res.json()) as ApiResponse;
        if (!res.ok || data.error) {
          throw new Error(data.error ?? `Request failed (${res.status})`);
        }
        if (!data.threads || data.threads.length === 0) {
          throw new Error(
            "No human review-comment threads found in this repo's recent activity. Try a more actively reviewed repo.",
          );
        }
        const state: TriageState = {
          owner: data.owner ?? "",
          repo: data.repo ?? "",
          threads: data.threads,
          prsFetched: data.prsScanned ?? INITIAL_BATCH,
          commentPage: data.commentPage ?? 1,
          isLoadingMore: false,
          exhausted: data.exhausted ?? false,
          sort: data.sort ?? "updated",
        };
        stateRef.current = state;
        setPhase({ kind: "triaging", state });
        if (source === "user" && state.owner && state.repo) {
          router.replace(`/r/${state.owner}/${state.repo}`);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setPhase({ kind: "error", message });
      }
    },
    [router],
  );

  useEffect(() => {
    if (!initialRepo) return;
    if (autoSubmittedRef.current) return;
    autoSubmittedRef.current = true;

    const parsed = parseRepoSlug(initialRepo);
    if (parsed) {
      const cached = readCache(parsed.owner, parsed.repo);
      if (cached) {
        const state: TriageState = {
          owner: parsed.owner,
          repo: parsed.repo,
          threads: cached.threads,
          prsFetched: cached.prsFetched,
          commentPage: cached.commentPage,
          sort: cached.sort,
          exhausted: cached.exhausted,
          isLoadingMore: false,
        };
        stateRef.current = state;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- cache lives in localStorage (client-only); restoring it in the useState initializer would mismatch the SSR render (see comment on the initializer above)
        setPhase({ kind: "triaging", state });
        return;
      }
    }

    void submit(initialRepo, "auto");
  }, [initialRepo, submit]);

  // Persist the active queue to localStorage on every change. Cold-load
  // resumes within the cache TTL skip the progressive re-fetch entirely.
  useEffect(() => {
    const state =
      phase.kind === "triaging" || phase.kind === "generating"
        ? phase.state
        : null;
    if (!state || !state.owner || !state.repo) return;
    writeCache(state.owner, state.repo, {
      threads: state.threads,
      prsFetched: state.prsFetched,
      commentPage: state.commentPage,
      sort: state.sort,
      exhausted: state.exhausted,
    });
  }, [phase]);

  const loadMore = useCallback(async () => {
    if (fetchingRef.current) return;
    const current = stateRef.current;
    if (!current || current.exhausted) return;

    fetchingRef.current = true;
    setTriageState((prev) => ({ ...prev, isLoadingMore: true }));

    const batchSize = nextBatchSize(current.prsFetched);
    const nextCommentPage = current.commentPage + 1;
    try {
      const res = await fetch(
        `/api/threads?repo=${current.owner}/${current.repo}&n=${batchSize}&skip=${current.prsFetched}&sort=${current.sort}&commentPage=${nextCommentPage}`,
        { cache: "no-store" },
      );
      const data = (await res.json()) as ApiResponse;
      if (!res.ok || data.error) {
        throw new Error(data.error ?? `Request failed (${res.status})`);
      }
      const incoming = data.threads ?? [];
      const scanned = data.prsScanned ?? batchSize;
      const serverExhausted = data.exhausted ?? false;
      setTriageState((prev) => {
        const seen = new Set(prev.threads.map((t) => t.threadId));
        const fresh = incoming.filter((t) => !seen.has(t.threadId));
        return {
          ...prev,
          threads: [...prev.threads, ...fresh],
          prsFetched: prev.prsFetched + scanned,
          commentPage: nextCommentPage,
          isLoadingMore: false,
          exhausted: serverExhausted,
        };
      });
    } catch (err) {
      console.error("loadMore failed", err);
      setTriageState((prev) => ({ ...prev, isLoadingMore: false }));
    } finally {
      fetchingRef.current = false;
    }
  }, []);

  if (phase.kind === "triaging") {
    return (
      <TriageView
        threads={phase.state.threads}
        storageKey={`triage:${phase.state.owner}/${phase.state.repo}`}
        repoLabel={`${phase.state.owner}/${phase.state.repo}`}
        sort={phase.state.sort}
        isLoadingMore={phase.state.isLoadingMore}
        exhausted={phase.state.exhausted}
        onPrefetch={loadMore}
        onBack={() => {
          stateRef.current = null;
          autoSubmittedRef.current = false;
          setPhase({ kind: "landing" });
          router.replace("/");
        }}
        onGenerate={(good) =>
          setPhase({ kind: "generating", state: phase.state, good })
        }
      />
    );
  }

  if (phase.kind === "generating") {
    return (
      <GenerationView
        goodThreads={phase.good}
        repoLabel={`${phase.state.owner}/${phase.state.repo}`}
        onBack={() => setPhase({ kind: "triaging", state: phase.state })}
        onHome={() => {
          stateRef.current = null;
          autoSubmittedRef.current = false;
          setPhase({ kind: "landing" });
          router.replace("/");
        }}
      />
    );
  }

  const isLoading = phase.kind === "loading";

  return (
    <div className="flex min-h-screen flex-col items-center bg-zinc-50 px-6 py-16 font-sans dark:bg-zinc-950">
      <main className="my-auto flex w-full max-w-3xl flex-col items-center gap-8 text-center">
        <div className="flex items-center gap-3">
          <div
            aria-hidden
            className="h-10 w-10 rounded-lg bg-gradient-to-br from-indigo-500 to-fuchsia-500"
          />
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            prsonas
          </h1>
        </div>
        <p className="max-w-md text-balance text-lg leading-7 text-zinc-700 dark:text-zinc-300">
          Distill your team&rsquo;s code review culture into a steering doc an
          AI reviewer can actually use. Triage real PR comments with two keys;
          let Claude do the rest.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit(url);
          }}
          className="flex w-full max-w-md flex-col gap-3"
        >
          <label
            htmlFor="repo"
            className="text-left text-sm font-medium uppercase tracking-wide text-zinc-600 dark:text-zinc-400"
          >
            Public GitHub repo
          </label>
          <div className="flex gap-2">
            <input
              id="repo"
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={isLoading}
              placeholder="https://github.com/owner/repo"
              className="flex-1 rounded-md border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-900 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
            />
            <button
              type="submit"
              disabled={isLoading}
              className="cursor-pointer rounded-md bg-zinc-900 px-4 py-2 text-base font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-zinc-50 dark:text-zinc-900 dark:hover:bg-zinc-200"
            >
              {isLoading ? "Loading…" : "Submit"}
            </button>
          </div>
          <p className="text-left text-sm text-zinc-600 dark:text-zinc-400">
            Pre-filled with <code className="font-mono">puma/puma</code> so
            you can dive in. Any public repo works.
          </p>
        </form>

        {phase.kind === "loading" && (
          <div className="flex items-center gap-2 text-base text-zinc-700 dark:text-zinc-200">
            <Spinner />
            <span>Pulling recent reviews from {phase.repoLabel}…</span>
          </div>
        )}

        {phase.kind === "error" && (
          <div className="w-full max-w-md rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-left text-base text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
            {phase.message}
          </div>
        )}

        <PersonaCards />
      </main>
      <footer className="mt-12 flex items-center gap-1.5 text-sm text-zinc-500 dark:text-zinc-400">
        <span>Built with</span>
        <Heart className="h-4 w-4" aria-label="love" strokeWidth={2} />
        <span>and</span>
        <Bot className="h-4 w-4" aria-label="robot" strokeWidth={2} />
        <span>by</span>
        <a
          href="https://github.com/nonrational/prsonas"
          target="_blank"
          rel="noopener noreferrer"
          className="cursor-pointer font-medium text-zinc-700 underline-offset-2 hover:underline dark:text-zinc-200"
        >
          @nonrational
        </a>
      </footer>
    </div>
  );
}

const PERSONAS = [
  {
    title: "Platform",
    tagline: "The principled engineer",
    blurb:
      "Idiomatic code, framework conventions, tooling habits. The reviewer who knows what good looks like in this stack.",
    gradient: "from-sky-500 to-cyan-500",
    Icon: Wrench,
  },
  {
    title: "Domain",
    tagline: "The product-savvy reviewer",
    blurb:
      "Business-logic preferences and design opinions — the why-we-do-it-this-way judgments that go past syntax.",
    gradient: "from-indigo-500 to-fuchsia-500",
    Icon: Compass,
  },
  {
    title: "Educator",
    tagline: "The patient mentor",
    blurb:
      "Context, alternatives, and explanation. The voice that guides newer contributors without being dogmatic.",
    gradient: "from-amber-500 to-rose-500",
    Icon: BookOpen,
  },
] as const;

function PersonaCards() {
  return (
    <section className="w-full" aria-labelledby="personas-heading">
      <div className="mb-4 flex flex-col items-center gap-1">
        <h2
          id="personas-heading"
          className="text-sm font-medium uppercase tracking-wide text-zinc-600 dark:text-zinc-400"
        >
          What you&rsquo;ll get
        </h2>
        <p className="text-base text-zinc-600 dark:text-zinc-400">
          A steering doc with three reviewer voices, drawn from your team&rsquo;s
          own comments.
        </p>
      </div>
      <ul className="grid gap-4 sm:grid-cols-3">
        {PERSONAS.map((p) => (
          <li
            key={p.title}
            className="flex flex-col gap-2 rounded-lg border border-zinc-200 bg-white p-5 text-left dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div
              aria-hidden
              className={`flex h-9 w-9 items-center justify-center rounded-md bg-gradient-to-br ${p.gradient} text-white`}
            >
              <p.Icon className="h-5 w-5" strokeWidth={2.25} />
            </div>
            <div className="flex flex-col">
              <span className="text-base font-semibold text-zinc-900 dark:text-zinc-50">
                {p.title}
              </span>
              <span className="text-sm text-zinc-500 dark:text-zinc-400">
                {p.tagline}
              </span>
            </div>
            <p className="text-sm leading-6 text-zinc-700 dark:text-zinc-300">
              {p.blurb}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Spinner() {
  return (
    <svg
      className="h-4 w-4 animate-spin text-zinc-500"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
    >
      <circle
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="3"
        strokeOpacity="0.25"
      />
      <path
        d="M22 12a10 10 0 0 1-10 10"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function friendlyRepoLabel(input: string): string {
  try {
    const url = new URL(input);
    if (url.hostname === "github.com") {
      return url.pathname.replace(/^\//, "").replace(/\.git$/, "");
    }
  } catch {
    // not a URL — assume slug
  }
  return input;
}
