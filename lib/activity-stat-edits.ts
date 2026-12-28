import { z } from "zod";

/**
 * Activity stats the athlete can correct by hand on the activity page:
 * distance, time, heart rate, elevation, power, cadence, calories and load.
 * Edits are stored in the zone2 account (intervals.icu cannot change most of
 * these, and Garmin and Fitbit are read-only) and applied on top of the
 * provider values everywhere the app reads the activity, including the
 * summary shared with the athlete's coach.
 */
export const ACTIVITY_STAT_EDIT_LIMITS = {
  distanceMeters: 1_000_000,
  movingTimeSeconds: 1_000_000,
  elapsedTimeSeconds: 1_000_000,
  averageHeartRate: 300,
  maxHeartRate: 300,
  elevationGainMeters: 20_000,
  averageWatts: 3_000,
  averageCadence: 300,
  calories: 50_000,
  trainingLoad: 2_000,
} as const;

export type ActivityStatKey = keyof typeof ACTIVITY_STAT_EDIT_LIMITS;

export const ACTIVITY_STAT_KEYS = Object.keys(
  ACTIVITY_STAT_EDIT_LIMITS,
) as ActivityStatKey[];

export type ActivityStatEdits = Partial<Record<ActivityStatKey, number>>;

const statShape = Object.fromEntries(
  ACTIVITY_STAT_KEYS.map((key) => [
    key,
    z
      .number()
      .min(0, "Stats can't be negative.")
      .max(ACTIVITY_STAT_EDIT_LIMITS[key], "That value is too large.")
      .optional(),
  ]),
) as Record<ActivityStatKey, z.ZodOptional<z.ZodNumber>>;

/** Full set of stat edits for one activity; a missing key uses the provider value. */
export const activityStatEditsSchema = z.object(statShape).strict();

/** Read stored stat edits, dropping anything invalid. */
export function parseActivityStatEdits(value: unknown): ActivityStatEdits | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out: ActivityStatEdits = {};
  for (const key of ACTIVITY_STAT_KEYS) {
    const raw = (value as Record<string, unknown>)[key];
    if (
      typeof raw === "number" &&
      Number.isFinite(raw) &&
      raw >= 0 &&
      raw <= ACTIVITY_STAT_EDIT_LIMITS[key]
    ) {
      out[key] = raw;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function sameStatEdits(
  a: ActivityStatEdits | null | undefined,
  b: ActivityStatEdits | null | undefined,
): boolean {
  for (const key of ACTIVITY_STAT_KEYS) {
    if ((a?.[key] ?? null) !== (b?.[key] ?? null)) return false;
  }
  return true;
}

/**
 * Return a copy of an activity (summary or detail) with the edits applied.
 * Average speed follows edited distance or moving time. The original object
 * is never changed, so cached provider payloads stay as they were.
 */
export function applyActivityStatEdits<T extends Record<string, unknown>>(
  activity: T,
  edits: ActivityStatEdits | null | undefined,
): T {
  if (!edits) return activity;
  const next: Record<string, unknown> = { ...activity, statEdits: edits };
  for (const key of ACTIVITY_STAT_KEYS) {
    const value = edits[key];
    if (value === undefined) continue;
    // Summaries have no elapsed time field; do not add one.
    if (key === "elapsedTimeSeconds" && !("elapsedTimeSeconds" in activity)) {
      continue;
    }
    next[key] = value;
  }
  if (
    edits.distanceMeters !== undefined ||
    edits.movingTimeSeconds !== undefined
  ) {
    const distance = next.distanceMeters;
    const time = next.movingTimeSeconds;
    if (
      typeof distance === "number" &&
      typeof time === "number" &&
      distance > 0 &&
      time > 0
    ) {
      next.averageSpeedMps = distance / time;
    }
  }
  return next as T;
}
