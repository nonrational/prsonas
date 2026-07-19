import { TriageView } from "@/components/TriageView";
import type { ReviewThread } from "@/lib/github";
import fixture from "@/fixtures/sample-threads.json";

export const dynamic = "force-static";

export default function TriageFixturePage() {
  const threads = (fixture as { threads: ReviewThread[] }).threads;
  return <TriageView threads={threads} storageKey="triage:fixture" />;
}
