"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Breadcrumbs, ProductCrumb, type Crumb } from "@/components/Breadcrumbs";
import type { ReviewThread, SortStrategy } from "@/lib/github";

type Verdict = "good" | "bad";

type Classifications = Record<string, Verdict>;

type Props = {
  threads: ReviewThread[];
  storageKey: string;
  repoLabel?: string;
  sort?: SortStrategy;
  isLoadingMore?: boolean;
  exhausted?: boolean;
  onPrefetch?: () => void;
  onBack?: () => void;
  onGenerate?: (good: ReviewThread[]) => void;
  onAllClassified?: (good: ReviewThread[]) => void;
};

const MIN_GOOD_FOR_GENERATE = 10;
const PREFETCH_LOOKAHEAD = 3;

export function TriageView({
  threads,
  storageKey,
  repoLabel,
  sort,
  isLoadingMore,
  exhausted,
  onPrefetch,
  onBack,
  onGenerate,
  onAllClassified,
}: Props) {
  const [classifications, setClassifications] = useState<Classifications>({});
  const [hydrated, setHydrated] = useState(false);
  const [animating, setAnimating] = useState<Verdict | null>(null);

  // Hydrate classifications from localStorage on mount. The storageKey is
  // stable per-repo so this only runs once meaningfully; subsequent batch
  // arrivals don't reset what the user has classified in-session.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Classifications;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is client-only; reading it in the useState initializer would mismatch the SSR render
        setClassifications(parsed);
      }
    } catch {
      // ignore parse / storage errors — start fresh
    } finally {
      setHydrated(true);
    }
  }, [storageKey]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(storageKey, JSON.stringify(classifications));
  }, [classifications, storageKey, hydrated]);

  // Cursor is DERIVED, not stored. Computing it from classifications + threads
  // in render means batch arrivals can't briefly index the stale cursor into
  // the new (longer) threads array — which was the source of the visible
  // "Card N of M" flash between progressive fetch batches.
  const cursor = useMemo(() => {
    const firstUnclassified = threads.findIndex(
      (t) => classifications[String(t.threadId)] === undefined,
    );
    return firstUnclassified === -1 ? threads.length : firstUnclassified;
  }, [classifications, threads]);

  // Count only classifications for threads in the current queue. Stored
  // classifications have no TTL, so after the 6h queue-cache expiry a
  // refetched queue can drop previously-classified threads — counting the
  // raw map would let the counter (and the Generate gate) claim more good
  // examples than actually get sent to /api/generate.
  const counts = useMemo(() => {
    let good = 0;
    let bad = 0;
    for (const t of threads) {
      const v = classifications[String(t.threadId)];
      if (v === "good") good++;
      else if (v === "bad") bad++;
    }
    return { good, bad, remaining: Math.max(0, threads.length - cursor) };
  }, [classifications, cursor, threads]);

  const current = threads[cursor];

  const classify = useCallback(
    (verdict: Verdict) => {
      if (!current || animating) return;
      setAnimating(verdict);
      setTimeout(() => {
        setClassifications((prev) => ({
          ...prev,
          [String(current.threadId)]: verdict,
        }));
        setAnimating(null);
      }, 150);
    },
    [current, animating],
  );

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      if (e.key === "f" || e.key === "F" || e.key === "ArrowLeft") {
        e.preventDefault();
        classify("bad");
      } else if (e.key === "j" || e.key === "J" || e.key === "ArrowRight") {
        e.preventDefault();
        classify("good");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [classify]);

  useEffect(() => {
    if (!hydrated) return;
    if (cursor >= threads.length && onAllClassified) {
      const good = threads.filter(
        (t) => classifications[String(t.threadId)] === "good",
      );
      onAllClassified(good);
    }
  }, [cursor, threads, classifications, hydrated, onAllClassified]);

  useEffect(() => {
    if (!onPrefetch || isLoadingMore || exhausted) return;
    const remaining = threads.length - cursor;
    if (remaining <= PREFETCH_LOOKAHEAD) {
      onPrefetch();
    }
  }, [cursor, threads.length, isLoadingMore, exhausted, onPrefetch]);

  function reset() {
    setClassifications({});
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-zinc-50 dark:bg-zinc-950">
      <Counters
        good={counts.good}
        bad={counts.bad}
        cursor={cursor}
        total={threads.length}
        goodThreshold={MIN_GOOD_FOR_GENERATE}
        repoLabel={repoLabel}
        sort={sort}
        onReset={reset}
        onBack={onBack}
        onGenerate={
          onGenerate
            ? () => {
                const good = threads.filter(
                  (t) => classifications[String(t.threadId)] === "good",
                );
                onGenerate(good);
              }
            : undefined
        }
        canGenerate={counts.good >= MIN_GOOD_FOR_GENERATE}
      />
      <main className="flex flex-1 items-start justify-center px-3 py-4 sm:px-4 sm:py-8">
        {current ? (
          <div className="flex w-full max-w-3xl flex-col gap-6">
            {Object.keys(classifications).length === 0 && (
              <p className="text-center text-sm text-zinc-500 dark:text-zinc-400">
                Use the buttons or press <strong className="font-semibold text-zinc-700 dark:text-zinc-300">←</strong> / <strong className="font-semibold text-zinc-700 dark:text-zinc-300">→</strong> to classify.
              </p>
            )}
            <div
              className={`transition-all duration-150 ease-in-out ${
                animating === "bad"
                  ? "-translate-x-8 opacity-0"
                  : animating === "good"
                    ? "translate-x-8 opacity-0"
                    : "translate-x-0 opacity-100"
              }`}
            >
              <TriageCard thread={current} />
            </div>
            <DesktopActionBar onBad={() => classify("bad")} onGood={() => classify("good")} />
          </div>
        ) : (
          <AllDone
            goodCount={counts.good}
            threshold={MIN_GOOD_FOR_GENERATE}
            isLoadingMore={isLoadingMore}
            exhausted={exhausted}
            onGenerate={
              onGenerate
                ? () => {
                    const good = threads.filter(
                      (t) => classifications[String(t.threadId)] === "good",
                    );
                    onGenerate(good);
                  }
                : undefined
            }
          />
        )}
      </main>
      {current ? (
        <MobileActionBar onBad={() => classify("bad")} onGood={() => classify("good")} />
      ) : null}
    </div>
  );
}

function buildCrumbs({
  onBack,
  repoLabel,
  sort,
}: {
  onBack?: () => void;
  repoLabel?: string;
  sort?: SortStrategy;
}): Crumb[] {
  const home: Crumb = {
    label: <ProductCrumb />,
    onClick: onBack,
    ariaLabel: "Back to landing",
  };
  if (!repoLabel) return [home];
  return [
    home,
    {
      label: (
        <span className="flex items-center gap-2">
          <span className="font-mono">{repoLabel}</span>
          {sort === "review_activity" ? (
            <span
              title="Recent merges had no review comments; showing PRs with the most review-thread activity instead"
              className="flex-shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-normal text-amber-800 dark:bg-amber-900/40 dark:text-amber-200 sm:px-2 sm:text-xs"
            >
              <span className="sm:hidden">activity</span>
              <span className="hidden sm:inline">by review activity</span>
            </span>
          ) : null}
        </span>
      ),
    },
  ];
}

function Counters({
  good,
  bad,
  cursor,
  total,
  goodThreshold,
  repoLabel,
  sort,
  onReset,
  onBack,
  onGenerate,
  canGenerate,
}: {
  good: number;
  bad: number;
  cursor: number;
  total: number;
  goodThreshold: number;
  repoLabel?: string;
  sort?: SortStrategy;
  onReset: () => void;
  onBack?: () => void;
  onGenerate?: () => void;
  canGenerate: boolean;
}) {
  const goodReady = good >= goodThreshold;
  const generateBtn = onGenerate ? (
    <button
      type="button"
      onClick={onGenerate}
      disabled={!canGenerate}
      aria-label="Generate steering doc"
      title="Generate steering doc"
      className="flex flex-shrink-0 cursor-pointer items-center justify-center rounded-md bg-zinc-900 text-sm font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-50 dark:text-zinc-900 dark:hover:bg-zinc-200 h-9 w-9 sm:h-auto sm:w-auto sm:px-3 sm:py-1.5"
    >
      <GenerateDocIcon className="h-5 w-5 sm:hidden" />
      <span className="hidden sm:inline">Generate steering doc</span>
    </button>
  ) : null;

  return (
    <header className="sticky top-0 z-10 border-b border-zinc-200 bg-white/80 px-3 py-2 text-base text-zinc-700 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-300 sm:px-6 sm:py-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <Breadcrumbs items={buildCrumbs({ onBack, repoLabel, sort })} />
          <div className="sm:hidden">{generateBtn}</div>
        </div>
        <div className="flex items-center gap-3 font-mono text-xs sm:gap-6 sm:text-sm">
          <span>
            <span className="text-emerald-600 dark:text-emerald-400">good</span>{" "}
            <span className={goodReady ? "font-bold text-emerald-600 dark:text-emerald-400" : ""}>
              {good}
            </span>
            <span className="text-zinc-500"> / {goodThreshold}</span>
          </span>
          <span>
            <span className="text-rose-600 dark:text-rose-400">bad</span> {bad}
          </span>
          <span className="text-zinc-600 dark:text-zinc-400">
            {cursor < total ? `Card ${cursor + 1} of ${total}` : `${total} cards`}
          </span>
          <button
            type="button"
            onClick={onReset}
            className="cursor-pointer rounded border border-zinc-300 px-2 py-1 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-900"
          >
            reset
          </button>
          <div className="hidden sm:block">{generateBtn}</div>
        </div>
      </div>
    </header>
  );
}

function GenerateDocIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="9" y1="13" x2="15" y2="13" />
      <line x1="9" y1="17" x2="13" y2="17" />
    </svg>
  );
}

function TriageCard({ thread }: { thread: ReviewThread }) {
  return (
    <article className="w-full max-w-3xl overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <header className="border-b border-zinc-200 px-5 py-3 dark:border-zinc-800">
        <a
          href={thread.prUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="cursor-pointer text-sm uppercase tracking-wide text-zinc-600 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
        >
          PR #{thread.prNumber}
        </a>
        <h2 className="mt-1 text-lg font-medium text-zinc-900 dark:text-zinc-50">
          {thread.prTitle}
        </h2>
        <p className="mt-1 font-mono text-sm text-zinc-600 dark:text-zinc-400">{thread.path}</p>
      </header>
      <DiffHunk key={String(thread.threadId)} hunk={thread.diffHunk} />
      <div className="space-y-4 border-t border-zinc-200 px-5 py-4 dark:border-zinc-800">
        {thread.comments.map((c) => (
          <CommentBubble
            key={c.id}
            author={c.author}
            avatarUrl={c.authorAvatarUrl}
            body={c.body}
            createdAt={c.createdAt}
          />
        ))}
      </div>
    </article>
  );
}

const HUNK_TAIL_LINES = 6;
const HUNK_COLLAPSE_THRESHOLD = 9;

function DiffHunk({ hunk }: { hunk: string }) {
  const [expanded, setExpanded] = useState(false);
  if (!hunk) return null;
  const lines = hunk.split("\n");

  // GitHub anchors review comments at the END of the hunk, so the head
  // is mostly upstream context — collapse it so the comment stays above
  // the fold on long hunks.
  const hasHeader = lines[0]?.startsWith("@@");
  const headerEnd = hasHeader ? 1 : 0;
  const shouldCollapse = !expanded && lines.length > HUNK_COLLAPSE_THRESHOLD;
  const tailStart = shouldCollapse
    ? Math.max(headerEnd, lines.length - HUNK_TAIL_LINES)
    : headerEnd;
  const hiddenCount = tailStart - headerEnd;

  return (
    <pre className="overflow-x-auto bg-zinc-50 px-5 py-3 font-mono text-sm leading-6 text-zinc-800 dark:bg-zinc-950 dark:text-zinc-200">
      {lines.slice(0, headerEnd).map((line, i) => (
        <DiffLine key={`h-${i}`} line={line} />
      ))}
      {hiddenCount > 0 ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-label={`Show ${hiddenCount} hidden line${hiddenCount === 1 ? "" : "s"}`}
          className="block w-full cursor-pointer text-left italic text-zinc-500 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-300"
        >
          … show {hiddenCount} more line{hiddenCount === 1 ? "" : "s"}
        </button>
      ) : null}
      {lines.slice(tailStart).map((line, i) => (
        <DiffLine key={`t-${tailStart + i}`} line={line} />
      ))}
    </pre>
  );
}

function DiffLine({ line }: { line: string }) {
  let cls = "";
  if (line.startsWith("+")) cls = "text-emerald-700 dark:text-emerald-400";
  else if (line.startsWith("-")) cls = "text-rose-700 dark:text-rose-400";
  else if (line.startsWith("@@")) cls = "text-indigo-600 dark:text-indigo-400";
  else cls = "text-zinc-600 dark:text-zinc-400";
  return <div className={cls}>{line || " "}</div>;
}

function CommentBubble({
  author,
  avatarUrl,
  body,
  createdAt,
}: {
  author: string;
  avatarUrl: string;
  body: string;
  createdAt: string;
}) {
  return (
    <div className="flex gap-3">
      {avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt={author}
          className="h-8 w-8 flex-shrink-0 rounded-full bg-zinc-200"
        />
      ) : (
        <div className="h-8 w-8 flex-shrink-0 rounded-full bg-zinc-200 dark:bg-zinc-700" />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2 text-sm">
          <span className="font-medium text-zinc-900 dark:text-zinc-50">{author}</span>
          <span className="text-zinc-500 dark:text-zinc-400">{formatTime(createdAt)}</span>
        </div>
        <p className="mt-1 whitespace-pre-wrap text-base leading-7 text-zinc-800 dark:text-zinc-100">
          {body}
        </p>
      </div>
    </div>
  );
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return iso;
  }
}

function AllDone({
  goodCount,
  threshold,
  isLoadingMore,
  exhausted,
  onGenerate,
}: {
  goodCount: number;
  threshold: number;
  isLoadingMore?: boolean;
  exhausted?: boolean;
  onGenerate?: () => void;
}) {
  const ready = goodCount >= threshold;

  if (isLoadingMore) {
    return (
      <div className="mt-16 flex flex-col items-center gap-3 text-center">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-600 dark:border-zinc-700 dark:border-t-zinc-300" />
        <p className="text-base text-zinc-700 dark:text-zinc-200">
          Pulling more review threads…
        </p>
      </div>
    );
  }

  return (
    <div className="mt-16 max-w-md text-center">
      <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">
        {exhausted ? "That's all the recent reviews" : "Queue empty"}
      </h2>
      <p className="mt-2 text-base leading-7 text-zinc-700 dark:text-zinc-200">
        {exhausted
          ? "We pulled every review thread we could find. "
          : "You classified everything in the queue. "}
        {ready ? (
          <span>
            You have <strong>{goodCount}</strong> good examples — enough to
            generate a steering doc.
          </span>
        ) : (
          <span>
            You need at least {threshold} good examples to generate a steering
            doc; you have {goodCount}.
          </span>
        )}
      </p>
      {ready && onGenerate && (
        <div className="mt-8 flex justify-center">
          <button
            type="button"
            onClick={onGenerate}
            className="flex items-center justify-center gap-2 rounded-md bg-zinc-900 px-6 py-3 text-base font-medium text-white hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-900 dark:hover:bg-zinc-200"
          >
            Generate steering doc
            <span aria-hidden>→</span>
          </button>
        </div>
      )}
    </div>
  );
}

function DesktopActionBar({ onBad, onGood }: { onBad: () => void; onGood: () => void }) {
  return (
    <div className="hidden sm:grid sm:grid-cols-2 sm:gap-4">
      <button
        type="button"
        onClick={onBad}
        className="flex items-center justify-center gap-3 rounded-md border border-rose-200 bg-rose-50 py-3 text-base font-medium text-rose-700 hover:bg-rose-100 active:bg-rose-200 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-900/60"
      >
        <span className="font-mono text-sm opacity-60">F / ←</span>
        Bad example
      </button>
      <button
        type="button"
        onClick={onGood}
        className="flex items-center justify-center gap-3 rounded-md border border-emerald-200 bg-emerald-50 py-3 text-base font-medium text-emerald-700 hover:bg-emerald-100 active:bg-emerald-200 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
      >
        Good example
        <span className="font-mono text-sm opacity-60">J / →</span>
      </button>
    </div>
  );
}

function MobileActionBar({ onBad, onGood }: { onBad: () => void; onGood: () => void }) {
  return (
    <div className="sticky bottom-0 z-10 grid grid-cols-2 gap-2 border-t border-zinc-200 bg-white/95 p-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95 sm:hidden">
      <button
        type="button"
        onClick={onBad}
        className="flex items-center justify-center gap-2 rounded-md border border-rose-200 bg-rose-50 py-3 text-base font-medium text-rose-700 active:bg-rose-100 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300"
      >
        <span aria-hidden>←</span>
        Bad
      </button>
      <button
        type="button"
        onClick={onGood}
        className="flex items-center justify-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 py-3 text-base font-medium text-emerald-700 active:bg-emerald-100 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
      >
        Good
        <span aria-hidden>→</span>
      </button>
    </div>
  );
}
