"use client";

import { useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  CalendarClock,
  CalendarRange,
  Dumbbell,
  FolderOpen,
  Library,
  Users,
  WandSparkles,
  type LucideIcon,
} from "lucide-react";
import { PillTabBar } from "@/components/ui/pill-tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { RaceCountdown } from "@/components/planning/race-countdown";
import type { WorkoutBuilderLoadRequest } from "@/components/planning/workout-builder";
import { useWorkoutLibrary } from "@/hooks/use-workout-library";
import type { ProviderStatus } from "@/lib/providers";
import type { WorkoutLibraryEntry } from "@/lib/workout-library";

type PlanningMode =
  | "race"
  | "annual"
  | "ai"
  | "workout"
  | "library"
  | "plans"
  | "community";

const PLANNING_MODES: readonly {
  id: PlanningMode;
  label: string;
  icon: LucideIcon;
}[] = [
  { id: "race", label: "Race plan", icon: CalendarClock },
  { id: "annual", label: "Annual plan", icon: CalendarRange },
  { id: "ai", label: "Plan with AI", icon: WandSparkles },
  { id: "workout", label: "Workout builder", icon: Dumbbell },
  { id: "library", label: "Workout library", icon: Library },
  { id: "plans", label: "My plans", icon: FolderOpen },
  { id: "community", label: "Community", icon: Users },
];

function PlannerPanelSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading planning tool"
      className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
    >
      <span className="sr-only">Loading planning tool...</span>
      <div aria-hidden="true">
        <Skeleton className="h-6 w-44" rounded="md" />
        <Skeleton className="mt-2 h-4 w-72 max-w-full" rounded="md" />
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <Skeleton className="h-11 w-full" rounded="lg" />
          <Skeleton className="h-11 w-full" rounded="lg" />
        </div>
        <Skeleton className="mt-4 h-32 w-full" rounded="xl" />
      </div>
    </div>
  );
}

const planBuilder = dynamic(
  () => import("@/components/planning/plan-builder").then((mod) => mod.PlanBuilder),
  { loading: () => <PlannerPanelSkeleton /> },
);
const annualPlanBuilder = dynamic(
  () =>
    import("@/components/planning/annual-plan-builder").then(
      (mod) => mod.AnnualPlanBuilder,
    ),
  { loading: () => <PlannerPanelSkeleton /> },
);
const aiPlanBuilder = dynamic(
  () =>
    import("@/components/planning/ai-plan-builder").then(
      (mod) => mod.AiPlanBuilder,
    ),
  { loading: () => <PlannerPanelSkeleton /> },
);
const workoutBuilder = dynamic(
  () =>
    import("@/components/planning/workout-builder").then(
      (mod) => mod.WorkoutBuilder,
    ),
  { loading: () => <PlannerPanelSkeleton /> },
);
const workoutLibrary = dynamic(
  () =>
    import("@/components/planning/workout-library").then(
      (mod) => mod.WorkoutLibrary,
    ),
  { loading: () => <PlannerPanelSkeleton /> },
);
const myPlansPanel = dynamic(
  () =>
    import("@/components/community/my-plans-panel").then(
      (mod) => mod.MyPlansPanel,
    ),
  { loading: () => <PlannerPanelSkeleton /> },
);
const communityPlansLibrary = dynamic(
  () =>
    import("@/components/community/community-plans-library").then(
      (mod) => mod.CommunityPlansLibrary,
    ),
  { loading: () => <PlannerPanelSkeleton /> },
);

/**
 * Planning hub with clear modes: a race plan template, an AI plan from a
 * prompt, a structured workout for intervals.icu or Garmin, a library of
 * saved workouts, your own plans, and community plans shared by athletes.
 * Each panel loads on first visit and stays mounted after that, so a
 * generated plan survives switching tabs.
 */
export function WorkoutPlanner({
  providers,
  initialMode,
  accountName = null,
}: {
  providers: ProviderStatus;
  initialMode?: PlanningMode;
  accountName?: string | null;
}) {
  const canUseCalendar = providers.intervals;
  const startMode: PlanningMode = initialMode ?? "race";
  const [mode, setMode] = useState<PlanningMode>(startMode);
  const [visited, setVisited] = useState<ReadonlySet<PlanningMode>>(
    () => new Set([startMode]),
  );
  const { entries, saveWorkout, removeWorkout } = useWorkoutLibrary();
  const [loadedWorkout, setLoadedWorkout] =
    useState<WorkoutBuilderLoadRequest | null>(null);
  const loadTokenRef = useRef(0);
  function selectMode(next: PlanningMode) {
    setMode(next);
    setVisited((current) =>
      current.has(next) ? current : new Set(current).add(next),
    );
  }

  function handleLoadWorkout(entry: WorkoutLibraryEntry) {
    loadTokenRef.current += 1;
    setLoadedWorkout({ form: entry.form, token: loadTokenRef.current });
    selectMode("workout");
  }

  const PlanBuilder = planBuilder;
  const AnnualPlanBuilder = annualPlanBuilder;
  const AiPlanBuilder = aiPlanBuilder;
  const WorkoutBuilder = workoutBuilder;
  const WorkoutLibrary = workoutLibrary;
  const MyPlansPanel = myPlansPanel;
  const CommunityPlansLibrary = communityPlansLibrary;

  return (
    <div className="space-y-5 sm:space-y-6">
      <RaceCountdown />
      <div className="flex flex-wrap items-center gap-2">
        <PillTabBar
          items={PLANNING_MODES}
          value={mode}
          onChange={selectMode}
          ariaLabel="Planning tools"
          idPrefix="planning-tab"
          panelIdPrefix="planning-panel"
        />
      </div>

      {visited.has("race") ? (
        <div
          id="planning-panel-race"
          role="tabpanel"
          aria-labelledby="planning-tab-race"
          tabIndex={0}
          hidden={mode !== "race"}
          className="focus-visible:outline-none"
        >
          <PlanBuilder canAddToCalendar={canUseCalendar} />
        </div>
      ) : null}

      {visited.has("annual") ? (
        <div
          id="planning-panel-annual"
          role="tabpanel"
          aria-labelledby="planning-tab-annual"
          tabIndex={0}
          hidden={mode !== "annual"}
          className="focus-visible:outline-none"
        >
          <AnnualPlanBuilder canAddToCalendar={canUseCalendar} />
        </div>
      ) : null}

      {visited.has("ai") ? (
        <div
          id="planning-panel-ai"
          role="tabpanel"
          aria-labelledby="planning-tab-ai"
          tabIndex={0}
          hidden={mode !== "ai"}
          className="focus-visible:outline-none"
        >
          <AiPlanBuilder canAddToCalendar={canUseCalendar} />
        </div>
      ) : null}

      {visited.has("workout") ? (
        <div
          id="planning-panel-workout"
          role="tabpanel"
          aria-labelledby="planning-tab-workout"
          tabIndex={0}
          hidden={mode !== "workout"}
          className="focus-visible:outline-none"
        >
          <WorkoutBuilder
            key={loadedWorkout ? `loaded-${loadedWorkout.token}` : "builder"}
            providers={providers}
            loadedWorkout={loadedWorkout}
            onSaveToLibrary={saveWorkout}
          />
        </div>
      ) : null}

      {visited.has("library") ? (
        <div
          id="planning-panel-library"
          role="tabpanel"
          aria-labelledby="planning-tab-library"
          tabIndex={0}
          hidden={mode !== "library"}
          className="focus-visible:outline-none"
        >
          <WorkoutLibrary
            workouts={entries}
            canUseCalendar={canUseCalendar}
            onLoad={handleLoadWorkout}
            onDelete={removeWorkout}
            onOpenBuilder={() => selectMode("workout")}
          />
        </div>
      ) : null}

      {visited.has("plans") ? (
        <div
          id="planning-panel-plans"
          role="tabpanel"
          aria-labelledby="planning-tab-plans"
          tabIndex={0}
          hidden={mode !== "plans"}
          className="focus-visible:outline-none"
        >
          <MyPlansPanel accountName={accountName} />
        </div>
      ) : null}

      {visited.has("community") ? (
        <div
          id="planning-panel-community"
          role="tabpanel"
          aria-labelledby="planning-tab-community"
          tabIndex={0}
          hidden={mode !== "community"}
          className="focus-visible:outline-none"
        >
          <CommunityPlansLibrary onOpenMyPlans={() => selectMode("plans")} />
        </div>
      ) : null}
    </div>
  );
}
