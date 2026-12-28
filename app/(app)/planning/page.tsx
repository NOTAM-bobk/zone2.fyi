import type { Metadata } from "next";
import { WorkoutPlanner } from "@/components/planning/workout-planner";
import { providersFromSession } from "@/lib/providers";
import { requireSession } from "@/lib/session-server";

export const metadata: Metadata = {
  title: "Planning",
};

export default async function PlanningPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const session = await requireSession();
  const params = await searchParams;
  const tab = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  return (
    <WorkoutPlanner
      providers={providersFromSession(session)}
      initialMode={
        tab === "plans" ? "plans" : tab === "community" ? "community" : undefined
      }
      accountName={session.account?.displayName ?? null}
    />
  );
}
