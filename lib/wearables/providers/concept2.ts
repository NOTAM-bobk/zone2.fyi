import { isValidDateKey, type DateKey } from "@/lib/date-keys";
import { WearableApiError } from "../errors";
import { listFrom, wearableGet, type WearableHttpContext } from "../http";
import {
  finiteNumber,
  nonNegativeNumber,
  positiveNumber,
  recordValue,
  round,
  sanitizeExternalId,
  textValue,
  type WearableActivity,
  type WearablePullResult,
  type WearableRange,
} from "../types";

/**
 * Concept2 Logbook API (OAuth2, client credentials in the form body).
 * Scopes: user:read and results:read. Results are read from
 * /api/users/me/results with from/to dates and page/per_page, and answer
 * { data: [...] }. Concept2 stores result time in tenths of a second.
 */

const PAGE_SIZE = 100;
const MAX_PAGES = 5;

/** Parse a Concept2 time value (tenths of a second) or clock string. */
export function concept2TimeSeconds(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? Math.round(value / 10) : null;
  }
  const text = textValue(value, 32);
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    return Math.round(Number(text) / 10);
  }
  const parts = text.split(":").map(Number);
  if (
    parts.length >= 2 &&
    parts.length <= 3 &&
    parts.every((part) => Number.isFinite(part) && part >= 0)
  ) {
    const seconds =
      parts.length === 3
        ? parts[0]! * 3_600 + parts[1]! * 60 + parts[2]!
        : parts[0]! * 60 + parts[1]!;
    return Math.round(seconds);
  }
  return null;
}

/** Map a Concept2 result to the app's activity type. */
export function concept2ActivityToIntervals(workoutType: unknown): string {
  const key = String(workoutType ?? "")
    .trim()
    .toLowerCase();
  if (key.includes("ski")) return "NordicSki";
  if (key.includes("bike")) return "Ride";
  return "Rowing";
}

function dayKeyOf(value: string | null): DateKey | null {
  if (!value) return null;
  const key = value.slice(0, 10);
  return isValidDateKey(key) ? key : null;
}

function isoStart(value: string | null, dayKey: DateKey): string {
  if (value) {
    const iso = value.includes("T") ? value : value.replace(" ", "T");
    const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso);
    const ms = Date.parse(hasZone ? iso : `${iso}Z`);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  return `${dayKey}T00:00:00.000Z`;
}

/** Parse one Concept2 Logbook result object. */
export function parseConcept2Result(raw: unknown): WearableActivity | null {
  const record = recordValue(raw);
  if (!record) return null;
  const idRaw = record.id;
  if (idRaw === undefined || idRaw === null) return null;
  const dateText = textValue(record.date_utc, 64) ?? textValue(record.date, 64);
  const dayKey =
    dayKeyOf(textValue(record.date, 64)) ?? dayKeyOf(dateText);
  if (!dayKey) return null;

  const tenths = nonNegativeNumber(record.time);
  const durationSeconds =
    tenths !== null && tenths > 0
      ? Math.round(tenths / 10)
      : concept2TimeSeconds(record.time_formatted);
  const distance = nonNegativeNumber(record.distance);
  const heartRate = recordValue(record.heart_rate);
  const averageHeartRate = positiveNumber(
    heartRate?.average ?? record.heart_rate_avg ?? record.average_heart_rate,
  );
  const maxHeartRate = positiveNumber(
    heartRate?.max ?? record.heart_rate_max ?? record.max_heart_rate,
  );
  const activityType = concept2ActivityToIntervals(
    record.workout_type ?? record.sport ?? record.type,
  );

  return {
    provider: "concept2",
    externalId: sanitizeExternalId(String(idRaw), "concept2"),
    name: `${activityType} workout`,
    activityType,
    startsAt: isoStart(dateText, dayKey),
    dayKey,
    durationSeconds,
    elapsedSeconds: durationSeconds,
    distanceMeters:
      distance !== null && distance > 0 ? round(distance, 1) : null,
    elevationGainMeters: null,
    averageHeartRate,
    maxHeartRate,
    averagePower: null,
    averageSpeedMps:
      distance !== null && distance > 0 && durationSeconds !== null && durationSeconds > 0
        ? round(distance / durationSeconds, 2)
        : null,
    calories: nonNegativeNumber(record.calories_total ?? record.calories),
  };
}

async function fetchResults(
  context: WearableHttpContext,
  range: WearableRange,
): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const payload = await wearableGet("concept2", context, "/users/me/results", {
      from: range.from,
      to: range.to,
      page: String(page),
      per_page: String(PAGE_SIZE),
    });
    const batch = listFrom(payload, ["data", "results"]);
    items.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    const record = recordValue(payload);
    const pagination = recordValue(recordValue(record?.meta)?.pagination);
    const totalPages =
      finiteNumber(pagination?.total_pages) ?? finiteNumber(record?.total_pages);
    if (totalPages !== null && page >= totalPages) break;
  }
  return items;
}

export async function pullConcept2(
  context: WearableHttpContext & { userId: string | null },
  range: WearableRange,
): Promise<WearablePullResult> {
  void context.userId;
  if (
    !isValidDateKey(range.from) ||
    !isValidDateKey(range.to) ||
    range.from > range.to
  ) {
    return { activities: [], wellness: [], warnings: [] };
  }
  let results: Record<string, unknown>[];
  try {
    results = await fetchResults(context, range);
  } catch (error) {
    if (
      error instanceof WearableApiError &&
      (error.kind === "unauthorized" || error.kind === "rate_limited")
    ) {
      throw error;
    }
    return { activities: [], wellness: [], warnings: ["concept2:results"] };
  }
  const byId = new Map<string, WearableActivity>();
  for (const item of results) {
    const activity = parseConcept2Result(item);
    if (activity && activity.dayKey >= range.from && activity.dayKey <= range.to) {
      byId.set(activity.externalId, activity);
    }
  }
  return {
    activities: [...byId.values()].sort((a, b) =>
      a.startsAt.localeCompare(b.startsAt),
    ),
    wellness: [],
    warnings: [],
  };
}

/** Lightweight Concept2 call to confirm the token still works. */
export async function checkConcept2(context: WearableHttpContext): Promise<void> {
  await wearableGet("concept2", context, "/users/me");
}
