import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CommunityPlanDetailView } from "@/components/community/community-plan-detail";
import { CommunityFrame } from "@/components/community/community-frame";
import type { CommunityViewer } from "@/components/community/community-shell";
import { Mascot } from "@/components/ui/mascot";
import {
  isCommunityPlanOwnedBy,
  lookupPublicCommunityPlan,
} from "@/lib/community-plans/server";
import { readSessionFromCookies } from "@/lib/session-server";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ id: string }>;
};

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { id } = await params;
  try {
    const lookup = await lookupPublicCommunityPlan(id);
    if (lookup.status === "found") {
      return {
        title: lookup.plan.title,
        description:
          lookup.plan.description ||
          `A training plan shared by ${lookup.plan.authorName} on zone2.fyi.`,
      };
    }
  } catch {
    // Fall through to the generic title.
  }
  return {
    title: "Community plan",
    description: "A training plan shared on zone2.fyi.",
  };
}

function PlanUnavailable({ message }: { message: string }) {
  return (
    <section className="mx-auto max-w-xl rounded-2xl surface-3d p-6 text-center shadow-panel sm:p-8">
      <Mascot bare pose="rest" size={72} className="mx-auto" />
      <h1 className="mt-3 text-xl font-semibold text-on-surface">
        This plan is not available right now
      </h1>
      <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-muted">
        {message}
      </p>
      <Link
        href="/community/plans"
        className="mt-5 inline-flex text-sm font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
      >
        Back to community plans
      </Link>
    </section>
  );
}

export default async function CommunityPlanPage({ params }: PageProps) {
  const { id } = await params;
  const session = await readSessionFromCookies();
  const viewer: CommunityViewer = {
    signedIn: Boolean(session?.account && session.demo !== true),
    isDemo: session?.demo === true,
    accountName: session?.account?.displayName ?? null,
  };

  let lookup;
  try {
    lookup = await lookupPublicCommunityPlan(id);
  } catch {
    return (
      <CommunityFrame viewer={viewer}>
        <PlanUnavailable message="Community plans could not be loaded. Try again in a moment." />
      </CommunityFrame>
    );
  }
  if (lookup.status === "not_found") notFound();
  if (lookup.status === "unavailable") {
    return (
      <CommunityFrame viewer={viewer}>
        <PlanUnavailable message={lookup.message} />
      </CommunityFrame>
    );
  }

  const plan = lookup.plan;
  const isOwner =
    viewer.signedIn && session?.account
      ? await isCommunityPlanOwnedBy(plan.id, session.account.id)
      : false;

  return (
    <CommunityFrame viewer={viewer}>
      <CommunityPlanDetailView plan={plan} viewer={viewer} isOwner={isOwner} />
    </CommunityFrame>
  );
}
