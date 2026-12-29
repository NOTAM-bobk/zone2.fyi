import { isValidDateKey, type DateKey } from "@/lib/date-keys";
import { WearableApiError } from "../errors";
import { listFrom, wearableGet, type WearableHttpContext } from "../http";
import {
  emptyWellness,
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
  type WearableWellness,
} from "../types";

/**
 * Suunto cloud API (OAuth2, Basic auth on the token endpoint). Scopes:
 * `workout` and `daily`. Workouts are listed newest first with /v2/workouts
 * (limit, offset, since in epoch milliseconds); daily activity and sleep come
 * from /v2/activity and /v2/sleep.
 */

const PAGE_LIMIT = 50;
const MAX_PAGES = 4;

/** Parse an ISO timestamp or an epoch seconds/milliseconds value. */
export function suuntoTime(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value * 1_000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : ms;
  }
  const text = textValue(value, 64);
  if (!text) return null;
  if (/^\d{10,13}$/.test(text)) return suuntoTime(Number(text));
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : null;
}

function suuntoDayKey(value: unknown): DateKey | null {
  const text = textValue(value, 64);
  if (text) {
    const key = text.slice(0, 10);
    if (isValidDateKey(key)) return key;
  }
  const ms = suuntoTime(value);
  return ms !== null ? new Date(ms).toISOString().slice(0, 10) : null;
}

/** Map a Suunto sport name or id to the app's activity type. */
export function suuntoSportToIntervals(sport: unknown): string {
  const key = String(sport ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
  if (!key) return "Workout";
  if (key.includes("trail")) return "TrailRun";
  if (key.includes("run") || key.includes("jog")) return "Run";
  if (key.includes("gravel")) return "GravelRide";
  if (key.includes("mountainbike") || key.includes("mtb")) return "MountainBikeRide";
  if (
    key.includes("cycl") ||
    key.includes("bike") ||
    key.includes("biking")
  ) {
    return "Ride";
  }
  if (key.includes("openwater") && key.includes("swim")) return "OpenWaterSwim";
  if (key.includes("swim")) return "Swim";
  if (key.includes("nordicwalk")) return "Walk";
  if (key.includes("walk")) return "Walk";
  if (key.includes("hik")) return "Hike";
  if (key.includes("row")) return "Rowing";
  if (key.includes("yoga")) return "Yoga";
  if (key.includes("pilates")) return "Pilates";
  if (
    key.includes("gym") ||
    key.includes("strength") ||
    key.includes("weight") ||
    key.includes("circuit")
  ) {
    return "WeightTraining";
  }
  if (key.includes("ski") || key.includes("snowboard")) return "NordicSki";
  if (key.includes("climb")) return "RockClimbing";
  return "Workout";
}

/** Parse one Suunto workout summary. */
export function parseSuuntoWorkout(raw: unknown): WearableActivity | null {
  const record = recordValue(raw);
  if (!record) return null;
  const keyRaw = record.workoutKey ?? record.workoutId ?? record.key ?? record.id;
  if (keyRaw === undefined || keyRaw === null) return null;
  const startMs = suuntoTime(record.startTime ?? record.start_time ?? record.date);
  if (startMs === null) return null;
  const startsAt = new Date(startMs).toISOString();
  const dayKey =
    suuntoDayKey(record.startTime ?? record.start_time) ?? startsAt.slice(0, 10);
  if (!isValidDateKey(dayKey)) return null;
  const sportName =
    textValue(record.sportName, 80) ??
    textValue(record.sport, 80) ??
    textValue(record.activityName, 80) ??
    "";
  const activityType = suuntoSportToIntervals(sportName);
  const moving =
    nonNegativeNumber(record.totalTime) ??
    nonNegativeNumber(record.duration) ??
    nonNegativeNumber(record.workoutTime);
  const elapsed =
    nonNegativeNumber(record.elapsedTime) ?? moving;
  const distance =
    nonNegativeNumber(record.totalDistance) ??
    nonNegativeNumber(record.distance);
  return {
    provider: "suunto",
    externalId: sanitizeExternalId(String(keyRaw), "suunto"),
    name: textValue(record.workoutName, 300) ?? textValue(record.name, 300) ?? `${activityType} workout`,
    activityType,
    startsAt,
    dayKey,
    durationSeconds: moving !== null ? round(moving, 0) : null,
    elapsedSeconds: elapsed !== null ? round(elapsed, 0) : null,
    distanceMeters: distance !== null ? round(distance, 1) : null,
    elevationGainMeters: positiveNumber(record.totalAscent ?? record.ascent),
    averageHeartRate: positiveNumber(record.avgHR ?? record.averageHeartRate),
    maxHeartRate: positiveNumber(record.maxHR ?? record.maxHeartRate),
    averagePower: positiveNumber(record.avgPower ?? record.averagePower),
    averageSpeedMps:
      distance !== null && moving !== null && moving > 0
        ? round(distance / moving, 2)
        : null,
    calories: nonNegativeNumber(
      record.energyConsumption ?? record.calories ?? record.energy,
    ),
  };
}

/** Parse one Suunto daily activity or sleep entry. */
export function parseSuuntoDaily(raw: unknown): WearableWellness | null {
  const record = recordValue(raw);
  if (!record) return null;
  const dayKey =
    suuntoDayKey(record.date ?? record.day ?? record.startTime ?? record.start_time) ??
    suuntoDayKey(record.sleepDate);
  if (!dayKey) return null;
  const day = emptyWellness("suunto", dayKey);
  const steps = nonNegativeNumber(record.steps ?? record.stepCount);
  if (steps !== null) day.steps = Math.round(steps);
  const sleepSeconds =
    nonNegativeNumber(record.totalSleepTime) ??
    nonNegativeNumber(record.sleepDuration) ??
    nonNegativeNumber(record.duration);
  if (sleepSeconds !== null && sleepSeconds > 0) {
    day.sleepSeconds = Math.round(sleepSeconds);
  }
  const score = finiteNumber(record.sleepScore);
  if (score !== null && score >= 0 && score <= 100) {
    day.sleepScore = round(score, 0);
  }
  const hrv = positiveNumber(record.hrv ?? record.avgHrv ?? record.nightlyHrv);
  if (hrv !== null) day.hrv = round(hrv, 1);
  const rhr = positiveNumber(record.restingHeartRate ?? record.restHR);
  if (rhr !== null) day.restingHeartRate = round(rhr, 0);
  if (
    day.steps === null &&
    day.sleepSeconds === null &&
    day.sleepScore === null &&
    day.hrv === null &&
    day.restingHeartRate === null
  ) {
    return null;
  }
  return day;
}

async function safeSection<T>(
  label: string,
  warnings: string[],
  run: () => Promise<T[]>,
): Promise<T[]> {
  try {
    return await run();
  } catch (error) {
    if (
      error instanceof WearableApiError &&
      (error.kind === "unauthorized" || error.kind === "rate_limited")
    ) {
      throw error;
    }
    warnings.push(`suunto:${label}`);
    return [];
  }
}

export async function pullSuunto(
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
  const warnings: string[] = [];
  const sinceMs = Date.parse(`${range.from}T00:00:00.000Z`);
  const untilMs = Date.parse(`${range.to}T23:59:59.999Z`);

  const activities = await safeSection("workouts", warnings, async () => {
    const found: WearableActivity[] = [];
    let offset = 0;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const payload = await wearableGet("suunto", context, "/v2/workouts", {
        limit: String(PAGE_LIMIT),
        offset: String(offset),
        since: String(sinceMs),
      });
      const items = listFrom(payload, ["workouts", "payload"]);
      for (const item of items) {
        const activity = parseSuuntoWorkout(item);
        if (!activity) continue;
        const startMs = Date.parse(activity.startsAt);
        if (startMs < sinceMs || startMs > untilMs) continue;
        found.push(activity);
      }
      if (items.length < PAGE_LIMIT) break;
      offset += PAGE_LIMIT;
    }
    return found;
  });

  const wellness = new Map<string, WearableWellness>();
  const addWellness = (entry: WearableWellness | null) => {
    if (!entry) return;
    if (entry.dayKey < range.from || entry.dayKey > range.to) return;
    const existing = wellness.get(entry.dayKey);
    if (!existing) {
      wellness.set(entry.dayKey, entry);
      return;
    }
    wellness.set(entry.dayKey, {
      ...existing,
      hrv: entry.hrv ?? existing.hrv,
      restingHeartRate: entry.restingHeartRate ?? existing.restingHeartRate,
      sleepSeconds: entry.sleepSeconds ?? existing.sleepSeconds,
      sleepScore: entry.sleepScore ?? existing.sleepScore,
      steps: entry.steps ?? existing.steps,
    });
  };

  const daily = await safeSection("activity", warnings, async () => {
    const payload = await wearableGet("suunto", context, "/v2/activity", {
      since: String(sinceMs),
      to: String(untilMs),
    });
    return listFrom(payload, ["activities", "daily", "payload"]);
  });
  for (const item of daily) addWellness(parseSuuntoDaily(item));

  const sleeps = await safeSection("sleep", warnings, async () => {
    const payload = await wearableGet("suunto", context, "/v2/sleep", {
      since: String(sinceMs),
      to: String(untilMs),
    });
    return listFrom(payload, ["sleeps", "sleep", "payload"]);
  });
  for (const item of sleeps) addWellness(parseSuuntoDaily(item));

  const byId = new Map<string, WearableActivity>();
  for (const activity of activities) byId.set(activity.externalId, activity);
  return {
    activities: [...byId.values()].sort((a, b) =>
      a.startsAt.localeCompare(b.startsAt),
    ),
    wellness: [...wellness.values()].sort((a, b) =>
      a.dayKey.localeCompare(b.dayKey),
    ),
    warnings,
  };
}

/** Lightweight Suunto call to confirm the token still works. */
export async function checkSuunto(context: WearableHttpContext): Promise<void> {
  await wearableGet("suunto", context, "/v2/workouts", {
    limit: "1",
    offset: "0",
  });
}
