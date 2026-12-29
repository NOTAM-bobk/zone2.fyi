import { addDays, isValidDateKey, type DateKey } from "@/lib/date-keys";
import { WearableApiError } from "../errors";
import { listFrom, wearableGet, type WearableHttpContext } from "../http";
import {
  emptyWellness,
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
 * WHOOP Developer API v2 (OAuth2, client credentials in the form body).
 * Scopes: read:recovery, read:cycles, read:sleep, read:workout, read:profile,
 * offline. Collection endpoints use limit, start, end (ISO-8601), and
 * nextToken, and answer { records, next_token }.
 */

const PAGE_LIMIT = 25;
const MAX_PAGES = 4;

/** Parse a WHOOP timezone offset like "+02:00" or "-0500" into minutes. */
export function whoopOffsetMinutes(value: unknown): number {
  const text = textValue(value, 10);
  if (!text) return 0;
  const match = /^([+-])(\d{1,2}):?(\d{2})?$/.exec(text.trim());
  if (!match) return 0;
  const sign = match[1] === "-" ? -1 : 1;
  const hours = Number(match[2] ?? 0);
  const minutes = Number(match[3] ?? 0);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return 0;
  return sign * (hours * 60 + minutes);
}

function localDayKey(ms: number, offsetMinutes: number): DateKey {
  return new Date(ms + offsetMinutes * 60_000).toISOString().slice(0, 10);
}

/** Map a WHOOP sport name to the app's activity type. */
export function whoopSportToIntervals(sport: unknown): string {
  const key = String(sport ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
  if (!key) return "Workout";
  if (key.includes("trail")) return "TrailRun";
  if (key.includes("run") || key.includes("jog")) return "Run";
  if (key.includes("gravel")) return "GravelRide";
  if (key.includes("mountainbike") || key.includes("mtb")) return "MountainBikeRide";
  if (key.includes("cycl") || key.includes("bike") || key.includes("spin")) {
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
    key.includes("weight") ||
    key.includes("strength") ||
    key.includes("functional") ||
    key.includes("crossfit") ||
    key.includes("hiit")
  ) {
    return "WeightTraining";
  }
  if (key.includes("ski") || key.includes("snowboard")) return "NordicSki";
  if (key.includes("climb")) return "RockClimbing";
  return "Workout";
}

function isScored(record: Record<string, unknown>): boolean {
  const state = textValue(record.score_state, 40);
  return !state || state.toUpperCase() === "SCORED";
}

/** Parse one WHOOP cycle into cycle id -> local start day. */
export function parseWhoopCycles(
  records: readonly Record<string, unknown>[],
): Map<string, DateKey> {
  const map = new Map<string, DateKey>();
  for (const record of records) {
    const id = record.id;
    const startRaw = textValue(record.start, 64);
    if (id === undefined || id === null || !startRaw) continue;
    const ms = Date.parse(startRaw);
    if (!Number.isFinite(ms)) continue;
    const dayKey = localDayKey(ms, whoopOffsetMinutes(record.timezone_offset));
    if (isValidDateKey(dayKey)) map.set(String(id), dayKey);
  }
  return map;
}

/** Parse one WHOOP recovery record (score, resting HR, HRV). */
export function parseWhoopRecovery(
  raw: unknown,
  cycles: ReadonlyMap<string, DateKey> = new Map(),
): WearableWellness | null {
  const record = recordValue(raw);
  if (!record || !isScored(record)) return null;
  const score = positiveNumber(record.recovery_score);
  const rhr = positiveNumber(record.resting_heart_rate);
  const hrv = positiveNumber(record.hrv_rmssd_milli);
  if (score === null && rhr === null && hrv === null) return null;
  const cycleId = String(record.cycle_id ?? "");
  let dayKey = cycles.get(cycleId) ?? null;
  if (!dayKey) {
    const created = textValue(record.created_at, 64);
    const key = created?.slice(0, 10) ?? "";
    dayKey = isValidDateKey(key) ? key : null;
  }
  if (!dayKey) return null;
  const day = emptyWellness("whoop", dayKey);
  if (score !== null && score <= 100) day.readiness = round(score, 0);
  if (rhr !== null && rhr < 220) day.restingHeartRate = round(rhr, 0);
  if (hrv !== null) day.hrv = round(hrv, 1);
  return day;
}

/** Parse one WHOOP sleep record into sleep duration and performance score. */
export function parseWhoopSleep(raw: unknown): WearableWellness | null {
  const record = recordValue(raw);
  if (!record || !isScored(record)) return null;
  if (record.nap === true) return null;
  const endRaw = textValue(record.end, 64);
  if (!endRaw) return null;
  const endMs = Date.parse(endRaw);
  if (!Number.isFinite(endMs)) return null;
  const dayKey = localDayKey(endMs, whoopOffsetMinutes(record.timezone_offset));
  if (!isValidDateKey(dayKey)) return null;
  const score = recordValue(record.score);
  const stages = recordValue(score?.stage_summary);
  const light = nonNegativeNumber(stages?.total_light_sleep_time_milli) ?? 0;
  const slow = nonNegativeNumber(stages?.total_slow_wave_sleep_time_milli) ?? 0;
  const rem = nonNegativeNumber(stages?.total_rem_sleep_time_milli) ?? 0;
  const inBed = nonNegativeNumber(stages?.total_in_bed_time_milli) ?? 0;
  const awake = nonNegativeNumber(stages?.total_awake_time_milli) ?? 0;
  const asleepMs = light + slow + rem > 0 ? light + slow + rem : Math.max(0, inBed - awake);
  const performance = positiveNumber(score?.sleep_performance_percentage);
  if (asleepMs <= 0 && performance === null) return null;
  const day = emptyWellness("whoop", dayKey);
  if (asleepMs > 0) day.sleepSeconds = Math.round(asleepMs / 1_000);
  if (performance !== null && performance <= 100) {
    day.sleepScore = round(performance, 0);
  }
  return day;
}

/** Parse one WHOOP workout record. */
export function parseWhoopWorkout(raw: unknown): WearableActivity | null {
  const record = recordValue(raw);
  if (!record || !isScored(record)) return null;
  const idRaw = record.id;
  if (idRaw === undefined || idRaw === null) return null;
  const startRaw = textValue(record.start, 64);
  const endRaw = textValue(record.end, 64);
  if (!startRaw || !endRaw) return null;
  const startMs = Date.parse(startRaw);
  const endMs = Date.parse(endRaw);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }
  const offset = whoopOffsetMinutes(record.timezone_offset);
  const dayKey = localDayKey(startMs, offset);
  if (!isValidDateKey(dayKey)) return null;
  const sportName =
    textValue(record.sport_name, 80) ??
    textValue(record.sport_id, 80) ??
    "";
  const activityType = whoopSportToIntervals(sportName);
  const score = recordValue(record.score);
  const durationSeconds = Math.round((endMs - startMs) / 1_000);
  const distance = nonNegativeNumber(score?.distance_meter);
  const kilojoules = nonNegativeNumber(score?.kilojoule);
  return {
    provider: "whoop",
    externalId: sanitizeExternalId(String(idRaw), "whoop"),
    name: `${activityType} workout`,
    activityType,
    startsAt: new Date(startMs).toISOString(),
    dayKey,
    durationSeconds,
    elapsedSeconds: durationSeconds,
    distanceMeters: distance !== null && distance > 0 ? round(distance, 1) : null,
    elevationGainMeters: positiveNumber(score?.altitude_gain_meter),
    averageHeartRate: positiveNumber(score?.average_heart_rate),
    maxHeartRate: positiveNumber(score?.max_heart_rate),
    averagePower: null,
    averageSpeedMps:
      distance !== null && distance > 0 && durationSeconds > 0
        ? round(distance / durationSeconds, 2)
        : null,
    // WHOOP records energy in kilojoules; 1 kcal = 4.184 kJ.
    calories:
      kilojoules !== null && kilojoules > 0
        ? Math.round(kilojoules / 4.184)
        : null,
  };
}

async function fetchRecords(
  context: WearableHttpContext,
  path: string,
  range: WearableRange,
): Promise<Record<string, unknown>[]> {
  const start = `${addDays(range.from, -1)}T00:00:00.000Z`;
  const end = `${addDays(range.to, 1)}T23:59:59.999Z`;
  const records: Record<string, unknown>[] = [];
  let nextToken: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const payload = await wearableGet("whoop", context, path, {
      limit: String(PAGE_LIMIT),
      start,
      end,
      ...(nextToken ? { nextToken } : {}),
    });
    records.push(...listFrom(payload, ["records"]));
    const record = recordValue(payload);
    const next = record ? textValue(record.next_token, 2_000) : null;
    if (!next && record && typeof record.next_token === "string") {
      nextToken = record.next_token.trim() || null;
    } else {
      nextToken = next;
    }
    if (!nextToken) break;
  }
  return records;
}

async function safeRecords(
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
    warnings.push(`whoop:${label}`);
    return [];
  }
}

export async function pullWhoop(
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
    });
  };

  const cyclesRaw = await safeRecords("cycles", warnings, () =>
    fetchRecords(context, "/cycles", range),
  );
  const cycles = parseWhoopCycles(cyclesRaw);

  const recoveries = await safeRecords("recovery", warnings, () =>
    fetchRecords(context, "/recovery", range),
  );
  for (const item of recoveries) merge(parseWhoopRecovery(item, cycles));

  const sleeps = await safeRecords("sleep", warnings, () =>
    fetchRecords(context, "/activity/sleep", range),
  );
  for (const item of sleeps) merge(parseWhoopSleep(item));

  const workouts = await safeRecords("workout", warnings, () =>
    fetchRecords(context, "/activity/workout", range),
  );
  const byId = new Map<string, WearableActivity>();
  for (const item of workouts) {
    const activity = parseWhoopWorkout(item);
    if (activity && activity.dayKey >= range.from && activity.dayKey <= range.to) {
      byId.set(activity.externalId, activity);
    }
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

/** Lightweight WHOOP call to confirm the token still works. */
export async function checkWhoop(context: WearableHttpContext): Promise<void> {
  await wearableGet("whoop", context, "/user/profile/basic");
}
