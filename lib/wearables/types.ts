import type { DateKey } from "@/lib/date-keys";
import type { WearableProviderId } from "./catalog";

/** Normalized workout pulled from a wearable provider before it is stored. */
export type WearableActivity = {
  provider: WearableProviderId;
  externalId: string;
  name: string;
  activityType: string;
  /** UTC ISO start time. */
  startsAt: string;
  /** Local calendar day for the activity log and calendar. */
  dayKey: DateKey;
  durationSeconds: number | null;
  elapsedSeconds: number | null;
  distanceMeters: number | null;
  elevationGainMeters: number | null;
  averageHeartRate: number | null;
  maxHeartRate: number | null;
  averagePower: number | null;
  averageSpeedMps: number | null;
  calories: number | null;
};

/** Normalized wellness reading for one local day. Null means "not given". */
export type WearableWellness = {
  provider: WearableProviderId;
  dayKey: DateKey;
  hrv: number | null;
  restingHeartRate: number | null;
  sleepSeconds: number | null;
  sleepScore: number | null;
  steps: number | null;
  weightKg: number | null;
  bodyFatPercent: number | null;
  readiness: number | null;
  bodyTemperatureDeviationC: number | null;
};

export type WearableRange = { from: DateKey; to: DateKey };

export type WearablePullResult = {
  activities: WearableActivity[];
  wellness: WearableWellness[];
  /** Sections that could not be read (for example a missing scope). */
  warnings: string[];
};

export type WearableFetchOptions = {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export function emptyWellness(
  provider: WearableProviderId,
  dayKey: DateKey,
): WearableWellness {
  return {
    provider,
    dayKey,
    hrv: null,
    restingHeartRate: null,
    sleepSeconds: null,
    sleepScore: null,
    steps: null,
    weightKg: null,
    bodyFatPercent: null,
    readiness: null,
    bodyTemperatureDeviationC: null,
  };
}

export function round(value: number, digits = 1): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function finiteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function positiveNumber(value: unknown): number | null {
  const parsed = finiteNumber(value);
  return parsed !== null && parsed > 0 ? parsed : null;
}

export function nonNegativeNumber(value: unknown): number | null {
  const parsed = finiteNumber(value);
  return parsed !== null && parsed >= 0 ? parsed : null;
}

export function textValue(value: unknown, max = 200): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

export function recordValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Make an external id safe for the app's activity id (`<provider>-<id>`) and
 * URL paths: letters, numbers, dashes, and underscores only, at most 64 chars.
 */
export function sanitizeExternalId(raw: string, provider: WearableProviderId): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 64 - provider.length - 1);
  return cleaned || "item";
}
