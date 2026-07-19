import { LandingExperience } from "@/components/LandingExperience";

type Params = Promise<{ owner: string; repo: string }>;

export const dynamic = "force-dynamic";

export default async function RepoTriagePage({ params }: { params: Params }) {
  const { owner, repo } = await params;
  return <LandingExperience initialRepo={`${owner}/${repo}`} />;
}
