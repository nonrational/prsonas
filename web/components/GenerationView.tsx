"use client";

import { useEffect, useRef, useState } from "react";
import { Breadcrumbs, ProductCrumb } from "@/components/Breadcrumbs";
import type { ReviewThread } from "@/lib/github";
import { STREAM_ERROR_MARKER } from "@/lib/streamError";

type Props = {
  goodThreads: ReviewThread[];
  repoLabel: string;
  onBack: () => void;
  onHome: () => void;
};

const GENERATION_MODEL = "claude-sonnet-4-6";

export function GenerationView({
  goodThreads,
  repoLabel,
  onBack,
  onHome,
}: Props) {
  const [output, setOutput] = useState("");
  const [status, setStatus] = useState<"streaming" | "done" | "error">(
    "streaming",
  );
  const [error, setError] = useState<string | null>(null);
  const startedRef = useRef(false);

  useEffect(() => {
    // Strict Mode in dev double-invokes effects; the startedRef guard plus
    // letting the fetch run uncancelled prevents the cleanup from aborting
    // the only in-flight request. The stream is finite and setState on an
    // unmounted component is a no-op in React 19.
    if (startedRef.current) return;
    startedRef.current = true;

    (async () => {
      try {
        const res = await fetch("/api/generate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            threads: goodThreads.map((t) => ({
              prNumber: t.prNumber,
              prTitle: t.prTitle,
              prUrl: t.prUrl,
              path: t.path,
              diffHunk: t.diffHunk,
              comments: t.comments,
            })),
            repoLabel,
          }),
        });
        if (!res.ok) {
          const text = await res.text();
          throw new Error(text || `Generation failed (${res.status})`);
        }
        if (!res.body) {
          throw new Error("Empty response body");
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let full = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          full += chunk;
          setOutput((prev) => prev + chunk);
        }
        // Mid-stream API failures arrive as an in-band sentinel (the HTTP
        // status was already sent) — split it back out so the status pill
        // and the .md download don't treat the error text as document.
        const errIdx = full.indexOf(STREAM_ERROR_MARKER);
        if (errIdx !== -1) {
          setOutput(full.slice(0, errIdx));
          setError(full.slice(errIdx + STREAM_ERROR_MARKER.length).trim());
          setStatus("error");
        } else {
          setStatus("done");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setStatus("error");
      }
    })();
  }, [goodThreads, repoLabel]);

  function download() {
    const frontmatter = buildFrontmatter({ repoLabel, goodThreads });
    const blob = new Blob([frontmatter + output], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `steering-${repoLabel.replace("/", "-")}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex min-h-screen flex-col bg-zinc-50 dark:bg-zinc-950">
      <header className="sticky top-0 z-10 border-b border-zinc-200 bg-white/80 px-3 py-2 text-base text-zinc-700 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-300 sm:px-6 sm:py-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="flex min-w-0 items-center justify-between gap-3">
            <Breadcrumbs
              items={[
                {
                  label: <ProductCrumb />,
                  onClick: onHome,
                  ariaLabel: "Back to landing",
                },
                {
                  label: <span className="font-mono">{repoLabel}</span>,
                  onClick: onBack,
                  ariaLabel: "Back to triage",
                },
                { label: "Steering doc" },
              ]}
            />
            <button
              type="button"
              onClick={download}
              disabled={!output}
              aria-label="Download .md"
              title="Download .md"
              className="flex h-9 w-9 flex-shrink-0 cursor-pointer items-center justify-center rounded-md bg-zinc-900 text-sm font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-50 dark:text-zinc-900 dark:hover:bg-zinc-200 sm:hidden"
            >
              <DownloadIcon className="h-5 w-5" />
            </button>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <StatusPill status={status} />
            <button
              type="button"
              onClick={download}
              disabled={!output}
              className="hidden cursor-pointer rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-50 dark:text-zinc-900 dark:hover:bg-zinc-200 sm:inline-block"
            >
              Download .md
            </button>
          </div>
        </div>
      </header>
      <main className="flex flex-1 justify-center px-3 py-4 sm:px-4 sm:py-8">
        <article className="w-full max-w-3xl overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          {status !== "error" || output ? (
            <pre className="overflow-x-auto whitespace-pre-wrap break-words px-4 py-4 font-mono text-sm leading-6 text-zinc-800 dark:text-zinc-100 sm:px-6 sm:py-5">
              {output || (
                <span className="text-zinc-500">Waiting for first token…</span>
              )}
              {status === "streaming" && output ? (
                <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-zinc-400 align-middle" />
              ) : null}
            </pre>
          ) : null}
          {status === "error" ? (
            <div
              className={`px-4 py-3 text-base text-rose-700 dark:text-rose-300 sm:px-6 sm:py-4 ${
                output ? "border-t border-rose-200 dark:border-rose-900" : ""
              }`}
            >
              {error}
            </div>
          ) : null}
        </article>
      </main>
    </div>
  );
}

function buildFrontmatter({
  repoLabel,
  goodThreads,
}: {
  repoLabel: string;
  goodThreads: ReviewThread[];
}): string {
  const prsCovered = new Set(goodThreads.map((t) => t.prNumber)).size;
  const distinctAuthors = new Set(
    goodThreads.flatMap((t) => t.comments.map((c) => c.author)),
  ).size;
  const generated = new Date().toISOString();

  return [
    "---",
    `source_repo: ${repoLabel}`,
    `generated_at: ${generated}`,
    `model: ${GENERATION_MODEL}`,
    `sample_size: ${goodThreads.length}`,
    `prs_covered: ${prsCovered}`,
    `distinct_authors: ${distinctAuthors}`,
    "---",
    "",
    "",
  ].join("\n");
}

function DownloadIcon({ className }: { className?: string }) {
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
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

function StatusPill({ status }: { status: "streaming" | "done" | "error" }) {
  if (status === "streaming")
    return (
      <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300">
        streaming
      </span>
    );
  if (status === "done")
    return (
      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
        done
      </span>
    );
  return (
    <span className="rounded-full bg-rose-100 px-2 py-0.5 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300">
      error
    </span>
  );
}
