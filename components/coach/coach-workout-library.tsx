"use client";

import { useState } from "react";
import { Dumbbell, Library, Plus } from "lucide-react";
import { PageHeading } from "@/components/app/page-heading";
import { WorkoutBuilder } from "@/components/planning/workout-builder";
import { WorkoutLibrary } from "@/components/planning/workout-library";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { MascotBadge } from "@/components/ui/mascot";
import { PillTabBar } from "@/components/ui/pill-tabs";
import {
  useCoachWorkouts,
  useDeleteCoachWorkout,
  useSaveCoachWorkout,
} from "@/hooks/use-coach";
import type { ProviderStatus } from "@/lib/providers";
import type { WorkoutLibraryEntry } from "@/lib/workout-library";

const COACHING_MIGRATION =
  "supabase/migrations/20261224000000_zone2_coaching.sql";

type CoachLibraryMode = "workout" | "library";

const MODES: readonly {
  id: CoachLibraryMode;
  label: string;
  icon: typeof Dumbbell;
}[] = [
  { id: "workout", label: "Workout builder", icon: Dumbbell },
  { id: "library", label: "Workout library", icon: Library },
];

function pageError(caught: unknown, fallback: string): string {
  return caught instanceof Error ? caught.message : fallback;
}

/**
 * Coach workout tools: the same tabbed Workout builder and Workout library
 * as the athlete Planning page. Saved workouts live on the server for the
 * coach account, and the planned activity form can fill itself from one.
 */
export function CoachWorkoutLibrary({
  providers,
}: {
  providers: ProviderStatus;
}) {
  const workoutsQuery = useCoachWorkouts(true);
  const saveWorkout = useSaveCoachWorkout();
  const deleteWorkout = useDeleteCoachWorkout();

  const [mode, setMode] = useState<CoachLibraryMode>("library");
  const [visited, setVisited] = useState<ReadonlySet<CoachLibraryMode>>(
    () => new Set<CoachLibraryMode>(["library"]),
  );
  const [editing, setEditing] = useState<WorkoutLibraryEntry | null>(null);
  const [builderToken, setBuilderToken] = useState(0);
  const [loadedWorkout, setLoadedWorkout] = useState<{
    form: WorkoutLibraryEntry["form"];
    token: number;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const configured = workoutsQuery.data?.configured !== false;
  const workouts = workoutsQuery.data?.workouts ?? [];
  const deleting = deleteWorkout.isPending;

  function selectMode(next: CoachLibraryMode) {
    setMode(next);
    setVisited((current) =>
      current.has(next) ? current : new Set(current).add(next),
    );
  }

  function resetMessages() {
    setNotice(null);
    setActionError(null);
  }

  function startNew() {
    resetMessages();
    setEditing(null);
    setLoadedWorkout(null);
    setBuilderToken((value) => value + 1);
    selectMode("workout");
  }

  function startEdit(entry: WorkoutLibraryEntry) {
    resetMessages();
    const token = builderToken + 1;
    setEditing(entry);
    setBuilderToken(token);
    setLoadedWorkout({ form: entry.form, token });
    selectMode("workout");
  }

  async function handleSave(form: WorkoutLibraryEntry["form"]) {
    resetMessages();
    const saved = await saveWorkout.mutateAsync({ id: editing?.id, form });
    setEditing(saved.workout);
    return saved;
  }

  async function handleDelete(id: string) {
    if (deleting) return;
    resetMessages();
    const entry = workouts.find((item) => item.id === id);
    try {
      await deleteWorkout.mutateAsync({ workoutId: id });
      if (editing?.id === id) {
        setEditing(null);
        setLoadedWorkout(null);
        setBuilderToken((value) => value + 1);
      }
      setNotice(
        `Removed "${entry?.name ?? "workout"}" from your workout library.`,
      );
    } catch (caught) {
      setActionError(
        pageError(caught, "Could not remove the saved workout. Try again."),
      );
    }
  }

  const initialLoading = workoutsQuery.isPending && !workoutsQuery.data;
  const initialError = workoutsQuery.isError && !workoutsQuery.data;

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <PillTabBar
          items={MODES}
          value={mode}
          onChange={selectMode}
          ariaLabel="Workout tools"
          idPrefix="coach-workout-tab"
          panelIdPrefix="coach-workout-panel"
        />
        {mode === "workout" &&
        editing &&
        !initialLoading &&
        !initialError &&
        configured ? (
          <Button variant="outline" className="sm:ml-auto" onClick={startNew}>
            <Plus aria-hidden="true" className="size-4" strokeWidth={2} />
            New workout
          </Button>
        ) : null}
      </div>

      {initialLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading workout library"
          className="space-y-5"
        >
          <span className="sr-only">Loading workout library...</span>
          <div aria-hidden="true" className="space-y-5">
            <span className="skeleton block h-10 w-48 max-w-full rounded-xl" />
            <span className="skeleton block h-64 w-full rounded-2xl" />
          </div>
        </div>
      ) : initialError ? (
        <>
          <PageHeading title="Workout library" />
          <div className="rounded-2xl surface-3d p-6 text-center shadow-panel">
          <MascotBadge pose="oops" size={56} className="mx-auto" />
          <h2 className="display-title mt-3 text-xl text-on-surface">
            Could not load your workout library
          </h2>
          <InlineAlert tone="error" className="mt-3 text-left">
            {pageError(
              workoutsQuery.error,
              "Could not load your workout library. Try again.",
            )}
          </InlineAlert>
          <Button
            className="mt-4"
            variant="outline"
            onClick={() => void workoutsQuery.refetch()}
            disabled={workoutsQuery.isFetching}
          >
            {workoutsQuery.isFetching ? "Trying again..." : "Try again"}
          </Button>
          </div>
        </>
      ) : !configured ? (
        <>
          <PageHeading title="Workout library" />
          <div className="rounded-2xl border border-dashed border-outline bg-surface-muted/40 p-5 sm:p-6">
          <MascotBadge pose="plan" size={52} />
          <h2 className="display-title mt-3 text-xl text-on-surface">
            Workout library storage is not set up yet
          </h2>
          <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-muted">
            Saved coach workouts need the same server storage as athletes and
            planned activities. Add it once, then build and save workouts here.
          </p>
          <ol className="mt-4 space-y-2 text-sm text-on-surface">
            <li className="rounded-2xl surface-3d px-3.5 py-2.5">
              1. Run{" "}
              <code className="rounded bg-surface-container px-1.5 py-0.5 font-mono text-[0.72rem]">
                {COACHING_MIGRATION}
              </code>{" "}
              in the Supabase SQL editor.
            </li>
            <li className="rounded-2xl surface-3d px-3.5 py-2.5">
              2. Set{" "}
              <code className="rounded bg-surface-container px-1.5 py-0.5 font-mono text-[0.72rem]">
                SUPABASE_URL
              </code>{" "}
              and{" "}
              <code className="rounded bg-surface-container px-1.5 py-0.5 font-mono text-[0.72rem]">
                SUPABASE_SERVICE_ROLE_KEY
              </code>{" "}
              for this deployment, then reload this page.
            </li>
          </ol>
          </div>
        </>
      ) : (
        <>
          {notice ? (
            <p
              role="status"
              className="rounded-xl border border-[color-mix(in_oklab,var(--data)_30%,transparent)] bg-data-soft px-3.5 py-2.5 text-sm text-on-surface"
            >
              {notice}
            </p>
          ) : null}
          {actionError ? <InlineAlert tone="error">{actionError}</InlineAlert> : null}

          {visited.has("workout") ? (
            <div
              id="coach-workout-panel-workout"
              role="tabpanel"
              aria-labelledby="coach-workout-tab-workout"
              tabIndex={0}
              hidden={mode !== "workout"}
              className="focus-visible:outline-none"
            >
              {editing ? (
                <p className="mb-2 text-xs font-medium text-muted">
                  Editing &quot;{editing.name}&quot;. Saving updates this saved
                  workout.
                </p>
              ) : null}
              <WorkoutBuilder
                key={builderToken}
                providers={providers}
                libraryMode
                loadedWorkout={loadedWorkout}
                onSaveToLibrary={handleSave}
              />
            </div>
          ) : null}

          {visited.has("library") ? (
            <div
              id="coach-workout-panel-library"
              role="tabpanel"
              aria-labelledby="coach-workout-tab-library"
              tabIndex={0}
              hidden={mode !== "library"}
              className="focus-visible:outline-none"
            >
              <WorkoutLibrary
                workouts={workouts}
                canUseCalendar={false}
                description="Saved workouts for your athletes, stored on your account. Open one in the builder to change it, or pick one when you plan an activity."
                onLoad={startEdit}
                onDelete={(id) => void handleDelete(id)}
                onOpenBuilder={startNew}
              />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
