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
 * Oura API v2 (OAuth2, client credentials in the form body). Scopes:
 * personal, daily, heartrate, workout. Collection endpoints live under
 * /v2/usercollection and use start_date / end_date (inclusive) and next_token.
 */

const MAX_PAGES = 4;

/** Map an Oura workout activity name to the app's activity type. */
export function ouraActivityToIntervals(activity: unknown): string {
  const key = String(activity ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
  if (!key) return "Workout";
  if (key.includes("trail")) return "TrailRun";
  if (key.includes("run") || key.includes("jog")) return "Run";
  if (key.includes("gravel")) return "GravelRide";
  if (key.includes("mountainbike") || key.includes("mtb")) return "MountainBikeRide";
  if (key.includes("cycl") || key.includes("bike") || key.includes("biking")) {
    return "Ride";
  }
  if (key.includes("openwater") && key.includes("swim")) return "OpenWaterSwim";
  if (key.includes("swim")) return "Swim";
  if (key.includes("walk")) return "Walk";
  if (key.includes("hik")) return "Hike";
  if (key.includes("row")) return "Rowing";
  if (key.includes("yoga")) return "Yoga";
  if (key.includes("pilates")) return "Pilates";
  if (
    key.includes("strength") ||
    key.includes("weight") ||
    key.includes("crossfit") ||
    key.includes("hiit") ||
    key.includes("bootcamp")
  ) {
    return "WeightTraining";
  }
  if (key.includes("ski") || key.includes("snowboard")) return "NordicSki";
  if (key.includes("climb")) return "RockClimbing";
  return "Workout";
}

function dayKeyOf(record: Record<string, unknown>): DateKey | null {
  const raw = textValue(record.day, 20) ?? textValue(record.date, 20);
  if (raw && isValidDateKey(raw.slice(0, 10))) return raw.slice(0, 10);
  const iso = textValue(record.timestamp, 40);
  if (iso) {
    const key = iso.slice(0, 10);
    if (isValidDateKey(key)) return key;
  }
  return null;
}

/** Parse one Oura detailed sleep object into wellness fields. */
export function parseOuraSleep(raw: unknown): WearableWellness | null {
  const record = recordValue(raw);
  if (!record) return null;
  const type = textValue(record.type, 40);
  // Detailed sleep includes naps; only the main night counts for wellness.
  if (type && /nap/i.test(type)) return null;
  const dayKey = dayKeyOf(record);
  if (!dayKey) return null;
  const day = emptyWellness("oura", dayKey);
  const total = nonNegativeNumber(record.total_sleep_duration);
  if (total !== null && total > 0) day.sleepSeconds = Math.round(total);
  const hrv = positiveNumber(record.average_hrv);
  if (hrv !== null) day.hrv = round(hrv, 1);
  // Oura's nightly lowest heart rate is the resting heart rate reading.
  const lowestHr = positiveNumber(record.lowest_heart_rate);
  if (lowestHr !== null && lowestHr < 220) {
    day.restingHeartRate = round(lowestHr, 0);
  }
  const temp = finiteNumber(record.temperature_deviation);
  if (temp !== null) day.bodyTemperatureDeviationC = round(temp, 2);
  return day;
}

/** Parse one Oura daily readiness object (score only; no bpm values). */
export function parseOuraReadiness(raw: unknown): WearableWellness | null {
  const record = recordValue(raw);
  if (!record) return null;
  const dayKey = dayKeyOf(record);
  if (!dayKey) return null;
  const score = finiteNumber(record.score);
  if (score === null || score < 0 || score > 100) return null;
  const day = emptyWellness("oura", dayKey);
  day.readiness = round(score, 0);
  return day;
}

/** Parse one Oura daily sleep object (sleep score only). */
export function parseOuraDailySleep(raw: unknown): WearableWellness | null {
  const record = recordValue(raw);
  if (!record) return null;
  const dayKey = dayKeyOf(record);
  if (!dayKey) return null;
  const score = finiteNumber(record.score);
  if (score === null || score < 0 || score > 100) return null;
  const day = emptyWellness("oura", dayKey);
  day.sleepScore = round(score, 0);
  return day;
}

/** Parse one Oura daily activity object (steps). */
export function parseOuraDailyActivity(raw: unknown): WearableWellness | null {
  const record = recordValue(raw);
  if (!record) return null;
  const dayKey = dayKeyOf(record);
  if (!dayKey) return null;
  const steps = nonNegativeNumber(record.steps);
  if (steps === null) return null;
  const day = emptyWellness("oura", dayKey);
  day.steps = Math.round(steps);
  return day;
}

/** Parse one Oura workout object. */
export function parseOuraWorkout(raw: unknown): WearableActivity | null {
  const record = recordValue(raw);
  if (!record) return null;
  const idRaw = record.id;
  if (idRaw === undefined || idRaw === null) return null;
  const startRaw = textValue(record.start_datetime, 64);
  const endRaw = textValue(record.end_datetime, 64);
  if (!startRaw || !endRaw) return null;
  const startMs = Date.parse(startRaw);
  const endMs = Date.parse(endRaw);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }
  const startsAt = new Date(startMs).toISOString();
  const dayKey = startRaw.slice(0, 10);
  if (!isValidDateKey(dayKey)) return null;
  const activityType = ouraActivityToIntervals(
    textValue(record.activity, 80) ?? textValue(record.label, 80),
  );
  const durationSeconds = Math.round((endMs - startMs) / 1_000);
  const distance = nonNegativeNumber(record.distance);
  return {
    provider: "oura",
    externalId: sanitizeExternalId(String(idRaw), "oura"),
    name: textValue(record.label, 300) ?? `${activityType} workout`,
    activityType,
    startsAt,
    dayKey,
    durationSeconds,
    elapsedSeconds: durationSeconds,
    distanceMeters: distance !== null && distance > 0 ? round(distance, 1) : null,
    elevationGainMeters: null,
    averageHeartRate: null,
    maxHeartRate: null,
    averagePower: null,
    averageSpeedMps:
      distance !== null && distance > 0 && durationSeconds > 0
        ? round(distance / durationSeconds, 2)
        : null,
    calories: nonNegativeNumber(record.calories),
  };
}

async function fetchCollection(
  context: WearableHttpContext,
  path: string,
  range: WearableRange,
): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  let nextToken: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const payload = await wearableGet("oura", context, path, {
      start_date: range.from,
      end_date: range.to,
      ...(nextToken ? { next_token: nextToken } : {}),
    });
    const batch = listFrom(payload, ["data"]);
    items.push(...batch);
    const record = recordValue(payload);
    const next = record ? textValue(record.next_token, 2_000) : null;
    if (!next) break;
    nextToken = next;
  }
  return items;
}

async function safeCollection(
  label: string,
  warnings: string[],
  run: () => Promise<Record<string, unknown>[]>,
): Promise<Record<string, unknown>[]> {
  try {
    return await run();
  } catch (error) {
    if (
      error instanceof WearableApiError &&
      (error.kind === "unauthorized" || error.kind === "rate_limited")
    ) {
      throw error;
    }
    warnings.push(`oura:${label}`);
    return [];
  }
}

export async function pullOura(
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
  const wellness = new Map<string, WearableWellness>();
  const merge = (entry: WearableWellness | null) => {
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
      weightKg: entry.weightKg ?? existing.weightKg,
      readiness: entry.readiness ?? existing.readiness,
      bodyTemperatureDeviationC:
        entry.bodyTemperatureDeviationC ?? existing.bodyTemperatureDeviationC,
    });
  };

  const sleep = await safeCollection("sleep", warnings, () =>
    fetchCollection(context, "/sleep", range),
  );
  for (const item of sleep) merge(parseOuraSleep(item));

  const dailySleep = await safeCollection("daily_sleep", warnings, () =>
    fetchCollection(context, "/daily_sleep", range),
  );
  for (const item of dailySleep) merge(parseOuraDailySleep(item));

  const readiness = await safeCollection("daily_readiness", warnings, () =>
    fetchCollection(context, "/daily_readiness", range),
  );
  for (const item of readiness) merge(parseOuraReadiness(item));

  const activity = await safeCollection("daily_activity", warnings, () =>
    fetchCollection(context, "/daily_activity", range),
  );
  for (const item of activity) merge(parseOuraDailyActivity(item));

  const workouts = await safeCollection("workout", warnings, () =>
    fetchCollection(context, "/workout", range),
  );
  const byId = new Map<string, WearableActivity>();
  for (const item of workouts) {
    const activityItem = parseOuraWorkout(item);
    if (activityItem) byId.set(activityItem.externalId, activityItem);
  }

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

/** Lightweight Oura call to confirm the token still works. */
export async function checkOura(context: WearableHttpContext): Promise<void> {
  await wearableGet("oura", context, "/personal_info");
}
