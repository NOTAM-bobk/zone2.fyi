import { z } from "zod";
import {
  GARMIN_WORKOUT_SPORTS,
  buildGarminWorkoutPlan,
  defaultWorkoutForm,
  parsePace,
  workoutPlanSchema,
  workoutStepsSchema,
  type GarminWorkoutPlan,
  type GarminWorkoutSimpleStep,
  type GarminWorkoutSport,
  type WorkoutFormValues,
} from "@/lib/garmin-mcp/workout-spec";
import { metersToDisplayDistance, type UnitSystem } from "@/lib/units";
import {
  describeWorkoutForCalendar,
  summarizeWorkoutPlan,
} from "@/lib/workout-planning";

/** Saved workouts stay in this browser and sync to the signed-in account. */
export const WORKOUT_LIBRARY_STORAGE_KEY = "zone2:workout-library:v1";
export const WORKOUT_LIBRARY_CHANGE_EVENT = "zone2:workout-library-changed";
export const WORKOUT_LIBRARY_MAX_ENTRIES = 100;

export type WorkoutLibraryEntry = {
  id: string;
  name: string;
  savedAt: string;
  form: WorkoutFormValues;
};

export const workoutFormSchema = z.object({
  name: z.string().max(120).catch(""),
  sport: z.enum(GARMIN_WORKOUT_SPORTS).catch("running"),
  scheduleDate: z.string().max(32).catch(""),
  description: z.string().max(500).catch(""),
  warmupMinutes: z.string().max(16).catch("10"),
  warmupZone: z.string().max(4).catch("0"),
  warmupPaceFast: z.string().max(16).catch(""),
  warmupPaceSlow: z.string().max(16).catch(""),
  warmupCustomTarget: z.string().max(600).catch(""),
  repeats: z.string().max(16).catch("5"),
  intervalMode: z.enum(["time", "distance"]).catch("distance"),
  intervalMinutes: z.string().max(16).catch("5"),
  intervalDistance: z.string().max(16).catch("1"),
  intervalTarget: z.enum(["none", "zone", "pace", "custom"]).catch("none"),
  intervalZone: z.string().max(4).catch("3"),
  paceFast: z.string().max(16).catch("4:30"),
  paceSlow: z.string().max(16).catch("4:45"),
  intervalCustomTarget: z.string().max(600).catch(""),
  recoveryMinutes: z.string().max(16).catch("2"),
  recoveryZone: z.string().max(4).catch("0"),
  recoveryCustomTarget: z.string().max(600).catch(""),
  cooldownMinutes: z.string().max(16).catch("10"),
  cooldownZone: z.string().max(4).catch("0"),
  cooldownPaceFast: z.string().max(16).catch(""),
  cooldownPaceSlow: z.string().max(16).catch(""),
  cooldownCustomTarget: z.string().max(600).catch(""),
  repeatDays: z.array(z.number().int().min(0).max(6)).max(7).catch([]),
  repeatWeeks: z.string().max(16).catch("4"),
  planSteps: workoutStepsSchema.optional().catch(undefined),
});

const entrySchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(120),
  savedAt: z.string().trim().min(1).max(40),
  form: workoutFormSchema,
});

const librarySchema = z.array(entrySchema).max(WORKOUT_LIBRARY_MAX_ENTRIES);

/** Read saved workouts from stored JSON. Bad values fall back to an empty list. */
export function parseWorkoutLibrary(raw: string | null): WorkoutLibraryEntry[] {
  if (!raw) return [];
  try {
    const parsed = librarySchema.safeParse(JSON.parse(raw) as unknown);
    if (!parsed.success) return [];
    return parsed.data;
  } catch {
    return [];
  }
}

export function serializeWorkoutLibrary(
  entries: readonly WorkoutLibraryEntry[],
): string {
  return JSON.stringify(entries.slice(0, WORKOUT_LIBRARY_MAX_ENTRIES));
}

/**
 * Make a library entry from a builder form. Dates and repeat settings are
 * cleared so a saved workout is a reusable template, not a scheduled copy.
 */
export function createWorkoutLibraryEntry(
  form: WorkoutFormValues,
  options: { id: string; now: string },
): WorkoutLibraryEntry {
  const name = form.name.trim().slice(0, 120) || "Untitled workout";
  const { planSteps, ...rest } = form;
  const savedSteps =
    planSteps && planSteps.length > 0 ? planSteps : undefined;
  return {
    id: options.id,
    name,
    savedAt: options.now,
    form: {
      ...defaultWorkoutForm(),
      ...rest,
      name,
      scheduleDate: "",
      repeatDays: [],
      repeatWeeks: "4",
      ...(savedSteps ? { planSteps: savedSteps } : {}),
    },
  };
}

export type StoredWorkoutPlanResult =
  | { ok: true; plan: GarminWorkoutPlan }
  | { ok: false; message: string };

/**
 * Build the plan for a saved workout. Timeline workouts keep their structured
 * steps in `form.planSteps`; older entries and form-built workouts fall back
 * to the classic form fields.
 */
export function buildStoredWorkoutPlan(
  form: WorkoutFormValues,
  unitSystem: UnitSystem,
): StoredWorkoutPlanResult {
  const savedSteps = form.planSteps;
  if (!savedSteps || savedSteps.length === 0) {
    const built = buildGarminWorkoutPlan(form, unitSystem);
    if (!built.ok) {
      return {
        ok: false,
        message:
          Object.values(built.errors)[0] ?? "Check the workout and try again.",
      };
    }
    return { ok: true, plan: built.plan };
  }

  // Check the shared details with the default step set, then validate the
  // saved steps against the workout plan schema.
  const meta = buildGarminWorkoutPlan(
    {
      ...defaultWorkoutForm(),
      name: form.name,
      sport: form.sport,
      scheduleDate: form.scheduleDate,
      description: form.description,
    },
    unitSystem,
  );
  if (!meta.ok) {
    return {
      ok: false,
      message:
        Object.values(meta.errors)[0] ?? "Check the workout and try again.",
    };
  }
  const checked = workoutPlanSchema.safeParse({
    ...meta.plan,
    steps: savedSteps,
  });
  if (!checked.success) {
    return {
      ok: false,
      message:
        checked.error.issues[0]?.message ??
        "Check the workout steps and try again.",
    };
  }
  return {
    ok: true,
    plan: { ...checked.data, scheduleDate: checked.data.scheduleDate ?? null },
  };
}

/* -------------------------------------------------------------------------- */
/* Calendar event values                                                      */
/* -------------------------------------------------------------------------- */

const SPORT_EVENT_TYPES: Record<GarminWorkoutSport, string> = {
  running: "Run",
  cycling: "Ride",
  swimming: "Swim",
  other: "Other",
};

/** Seconds per kilometer used when a distance step has no pace target. */
const DEFAULT_PACE_SECONDS_PER_KM: Record<GarminWorkoutSport, number> = {
  running: 300,
  cycling: 150,
  swimming: 1_200,
  other: 300,
};

function estimateStepSeconds(
  step: GarminWorkoutSimpleStep,
  sport: GarminWorkoutSport,
): number {
  if (step.duration.type === "time") {
    return Math.max(5, Math.round(step.duration.seconds));
  }
  if (step.duration.type === "distance") {
    let pacePerKm = DEFAULT_PACE_SECONDS_PER_KM[sport];
    if (step.target?.type === "pace") {
      const fastest = parsePace(step.target.fastest);
      const slowest = parsePace(step.target.slowest);
      if (fastest !== null && slowest !== null) {
        pacePerKm = (fastest + slowest) / 2;
      }
    }
    return Math.max(5, Math.round((step.duration.meters / 1_000) * pacePerKm));
  }
  // A lap-button step has no fixed time; count two minutes like the export.
  return 120;
}

function estimatePlanSeconds(plan: GarminWorkoutPlan): number {
  let seconds = 0;
  for (const step of plan.steps) {
    if (step.kind === "repeat") {
      for (const inner of step.steps) {
        seconds += estimateStepSeconds(inner, plan.sport) * step.times;
      }
    } else {
      seconds += estimateStepSeconds(step, plan.sport);
    }
  }
  return seconds;
}

export const EVENT_DESCRIPTION_MAX = 1_000;
export const EVENT_NAME_MAX = 160;

/** Event editor fields filled from a saved workout. */
export type LibraryEventFields = {
  category: "WORKOUT";
  type: string;
  name: string;
  description: string;
  durationMinutes: string;
  /** In the athlete's display units (km or mi); empty when there is no distance. */
  distance: string;
};

/** Estimated length of a saved workout in whole minutes. */
export function estimateWorkoutLibraryMinutes(
  entry: WorkoutLibraryEntry,
  unitSystem: UnitSystem,
): number | null {
  const built = buildStoredWorkoutPlan(entry.form, unitSystem);
  if (!built.ok) return null;
  const seconds = estimatePlanSeconds(built.plan);
  if (seconds <= 0) return null;
  return Math.min(10_080, Math.max(1, Math.round(seconds / 60)));
}

/**
 * Turn a saved library workout into values for the New Event form. The
 * structured steps become readable notes plus the same intervals.icu workout
 * text used by the Planning page, so the event can be saved to the calendar.
 */
export function libraryWorkoutToEventFields(
  entry: WorkoutLibraryEntry,
  unitSystem: UnitSystem,
): LibraryEventFields {
  const name =
    (entry.name.trim() || entry.form.name.trim() || "Saved workout").slice(
      0,
      EVENT_NAME_MAX,
    );
  const type = SPORT_EVENT_TYPES[entry.form.sport] ?? "Other";
  const built = buildStoredWorkoutPlan(entry.form, unitSystem);
  if (!built.ok) {
    return {
      category: "WORKOUT",
      type,
      name,
      description: entry.form.description.trim().slice(0, EVENT_DESCRIPTION_MAX),
      durationMinutes: "",
      distance: "",
    };
  }

  const plan = built.plan;
  const description = (describeWorkoutForCalendar(plan, unitSystem) ?? "").slice(
    0,
    EVENT_DESCRIPTION_MAX,
  );
  const seconds = estimatePlanSeconds(plan);
  const minutes =
    seconds > 0 ? String(Math.min(10_080, Math.max(1, Math.round(seconds / 60)))) : "";
  const totals = summarizeWorkoutPlan(plan);
  const distance =
    totals.distanceMeters !== null && totals.distanceMeters > 0
      ? String(
          Math.round(
            metersToDisplayDistance(totals.distanceMeters, unitSystem) * 100,
          ) / 100,
        )
      : "";

  return {
    category: "WORKOUT",
    type,
    name: name || plan.name.slice(0, EVENT_NAME_MAX),
    description,
    durationMinutes: minutes,
    distance,
  };
}

/** Saved time as a YYYY-MM-DD key, or null for bad dates. */
export function libraryEntrySavedDay(entry: WorkoutLibraryEntry): string | null {
  const day = entry.savedAt.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}
