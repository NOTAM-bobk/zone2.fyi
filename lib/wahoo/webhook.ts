import { z } from "zod";
import { dateKeyInWahooTimeZone, wahooWorkoutTypeToIntervals } from "./workout";

/**
 * Wahoo webhook payload parsing. A workout_summary event carries the matching
 * Wahoo user id plus the summary numbers (usually decimal strings) and the
 * parent workout record.
 */

export const WAHOO_WEBHOOK_EVENT_TYPE = "workout_summary";

const idSchema = z
  .union([z.number().int().positive(), z.string().trim().regex(/^[0-9]{1,32}$/)])
  .transform((value) => String(value));

const numericValue = z
  .union([z.number().finite(), z.string().trim().max(40)])
  .optional()
  .nullable();

const startsSchema = z
  .string()
  .min(10)
  .max(64)
  .refine((value) => Number.isFinite(Date.parse(value)), "Invalid start time.");

export const wahooWorkoutSummaryEventSchema = z.object({
  id: idSchema.optional(),
  ascent_accum: numericValue,
  cadence_avg: numericValue,
  calories_accum: numericValue,
  distance_accum: numericValue,
  duration_active_accum: numericValue,
  duration_paused_accum: numericValue,
  duration_total_accum: numericValue,
  heart_rate_avg: numericValue,
  max_heart_rate: numericValue,
  power_avg: numericValue,
  power_bike_np_last: numericValue,
  speed_avg: numericValue,
  time_zone: z.string().trim().max(64).optional().nullable(),
  workout: z.object({
    id: idSchema,
    starts: startsSchema,
    minutes: z.union([z.number(), z.string()]).optional().nullable(),
    name: z.string().max(300).optional().nullable(),
    workout_type_id: z
      .union([z.number().int(), z.string().trim().regex(/^\d+$/)])
      .optional()
      .nullable(),
  }),
});

export type WahooWorkoutSummaryEvent = z.infer<typeof wahooWorkoutSummaryEventSchema>;

export type WahooNormalizedSummary = {
  wahooWorkoutId: string;
  summaryId: string | null;
  name: string;
  sportTypeId: number | null;
  activityType: string;
  startsAt: string;
  dayKey: string;
  timeZone: string | null;
  durationSeconds: number | null;
  elapsedSeconds: number | null;
  distanceMeters: number | null;
  elevationGainMeters: number | null;
  averageHeartRate: number | null;
  averagePower: number | null;
  averageSpeedMps: number | null;
  calories: number | null;
};

export function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function positiveOrNull(value: number | null): number | null {
  return value !== null && value > 0 ? value : null;
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Compare the webhook token without leaking timing information. */
export function isWahooWebhookTokenValid(
  provided: unknown,
  expected: string,
): boolean {
  if (typeof provided !== "string" && typeof provided !== "number") return false;
  const left = String(provided);
  if (left.length === 0 || left.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return diff === 0;
}

function normalizeSummary(
  summary: WahooWorkoutSummaryEvent,
): WahooNormalizedSummary {
  const workout = summary.workout;
  const startsAt = new Date(workout.starts).toISOString();
  const startMs = Date.parse(startsAt);
  const dayKey = dateKeyInWahooTimeZone(startMs, summary.time_zone ?? null);
  const sportTypeId =
    workout.workout_type_id === null || workout.workout_type_id === undefined
      ? null
      : Math.round(Number(workout.workout_type_id));
  const activityType = wahooWorkoutTypeToIntervals(sportTypeId);
  const activeSeconds = positiveOrNull(toFiniteNumber(summary.duration_active_accum));
  const totalSeconds = positiveOrNull(toFiniteNumber(summary.duration_total_accum));
  const durationSeconds = activeSeconds ?? totalSeconds;
  const elapsedSeconds = totalSeconds ?? activeSeconds;
  const distanceMeters = positiveOrNull(toFiniteNumber(summary.distance_accum));
  const speed = positiveOrNull(toFiniteNumber(summary.speed_avg));
  const averageSpeedMps =
    speed ??
    (distanceMeters !== null && durationSeconds !== null
      ? round(distanceMeters / durationSeconds, 2)
      : null);
  const name =
    workout.name?.trim().slice(0, 300) ||
    `${activityType} workout`;
  return {
    wahooWorkoutId: workout.id,
    summaryId: summary.id ?? null,
    name,
    sportTypeId,
    activityType,
    startsAt,
    dayKey,
    timeZone: summary.time_zone ?? null,
    durationSeconds: durationSeconds !== null ? round(durationSeconds) : null,
    elapsedSeconds: elapsedSeconds !== null ? round(elapsedSeconds, 2) : null,
    distanceMeters: distanceMeters !== null ? round(distanceMeters, 1) : null,
    elevationGainMeters: (() => {
      const ascent = toFiniteNumber(summary.ascent_accum);
      return ascent !== null ? round(ascent, 1) : null;
    })(),
    averageHeartRate: (() => {
      const hr = toFiniteNumber(summary.heart_rate_avg);
      return hr !== null && hr > 0 ? round(hr, 2) : null;
    })(),
    averagePower: (() => {
      const power = toFiniteNumber(summary.power_avg);
      return power !== null && power > 0 ? round(power, 2) : null;
    })(),
    averageSpeedMps,
    calories: (() => {
      const calories = toFiniteNumber(summary.calories_accum);
      return calories !== null && calories > 0 ? round(calories) : null;
    })(),
  };
}

/** Parse the workout_summary section of a verified webhook payload. */
export function parseWahooWorkoutSummary(
  rawSummary: unknown,
): { ok: true; summary: WahooNormalizedSummary } | { ok: false } {
  const parsed = wahooWorkoutSummaryEventSchema.safeParse(rawSummary);
  if (!parsed.success) return { ok: false };
  return { ok: true, summary: normalizeSummary(parsed.data) };
}
