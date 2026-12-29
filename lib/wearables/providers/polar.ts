import { addDays, eachDayKey, isValidDateKey, type DateKey } from "@/lib/date-keys";
import { WearableApiError } from "../errors";
import { listFrom, wearableGet, wearablePost, type WearableHttpContext } from "../http";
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
 * Polar AccessLink API v3. OAuth2 scope: accesslink.read_all (Basic auth on
 * the token endpoint). Data is read with the user's access token from
 * /exercises, /sleep, /activities, and /physical-information by date.
 */

const POLAR_MAX_DAYS = 31;
const POLAR_SCOPE = "accesslink.read_all";

/** Parse a Polar duration: ISO 8601 (PT1H2M3S), clock string, or seconds. */
export function polarDurationSeconds(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const seconds = Number(text);
    return Number.isFinite(seconds) ? Math.round(seconds) : null;
  }
  const iso = /^P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(
    text,
  );
  if (iso && (iso[1] || iso[2] || iso[3] || iso[4])) {
    const seconds =
      Number(iso[1] ?? 0) * 86_400 +
      Number(iso[2] ?? 0) * 3_600 +
      Number(iso[3] ?? 0) * 60 +
      Number(iso[4] ?? 0);
    return Math.round(seconds);
  }
  const parts = text.split(":").map(Number);
  if (parts.length >= 2 && parts.every((part) => Number.isFinite(part))) {
    if (parts.length === 2) return Math.round(parts[0]! * 60 + parts[1]!);
    if (parts.length === 3) {
      return Math.round(parts[0]! * 3_600 + parts[1]! * 60 + parts[2]!);
    }
  }
  return null;
}

/** Map a Polar sport or detailed sport name to the app's activity type. */
export function polarSportToIntervals(sport: unknown): string {
  const key = String(sport ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  if (!key) return "Workout";
  if (key.includes("TRAIL")) return "TrailRun";
  if (key.includes("RUN")) return "Run";
  if (key.includes("GRAVEL")) return "GravelRide";
  if (key.includes("MOUNTAIN_BIKE") || key.includes("MTB")) return "MountainBikeRide";
  if (key.includes("CYCLE") || key.includes("BIKING") || key.includes("CYCLING")) {
    return "Ride";
  }
  if (key.includes("OPEN_WATER") && key.includes("SWIM")) return "OpenWaterSwim";
  if (key.includes("SWIM")) return "Swim";
  if (key.includes("NORDIC_WALK")) return "Walk";
  if (key.includes("WALK")) return "Walk";
  if (key.includes("HIK")) return "Hike";
  if (key.includes("ROW")) return "Rowing";
  if (key.includes("YOGA")) return "Yoga";
  if (key.includes("PILATES")) return "Pilates";
  if (key.includes("STRENGTH") || key.includes("GYM") || key.includes("CIRCUIT")) {
    return "WeightTraining";
  }
  if (key.includes("SKI")) return "NordicSki";
  if (key.includes("CLIMB")) return "RockClimbing";
  return "Workout";
}

function isoFromStart(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value * 1_000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const text = textValue(value, 64);
  if (!text) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** Local date key from "2026-01-05T07:30:00.000" or "2026-01-05 07:30:00". */
function localDayKey(value: unknown): DateKey | null {
  const text = textValue(value, 64);
  if (!text) return null;
  const key = text.slice(0, 10);
  return isValidDateKey(key) ? key : null;
}

/** Parse one Polar exercise object. */
export function parsePolarExercise(raw: unknown): WearableActivity | null {
  const record = recordValue(raw);
  if (!record) return null;
  const idRaw = record.id ?? record.upload_time;
  if (idRaw === undefined || idRaw === null) return null;
  const startsAt = isoFromStart(record.start_time);
  if (!startsAt) return null;
  const dayKey =
    localDayKey(record.start_time) ?? startsAt.slice(0, 10);
  if (!isValidDateKey(dayKey)) return null;
  const duration = polarDurationSeconds(record.duration);
  const distance = nonNegativeNumber(record.distance);
  const sportName =
    textValue(record.detailed_sport_info, 80) ?? textValue(record.sport, 80) ?? "";
  const activityType = polarSportToIntervals(sportName);
  return {
    provider: "polar",
    externalId: sanitizeExternalId(String(idRaw), "polar"),
    name: textValue(record.name, 300) ?? `${activityType} workout`,
    activityType,
    startsAt,
    dayKey,
    durationSeconds: duration,
    elapsedSeconds: duration,
    distanceMeters: distance !== null ? round(distance, 1) : null,
    elevationGainMeters: null,
    averageHeartRate: positiveNumber(record.average_heart_rate),
    maxHeartRate: positiveNumber(record.max_heart_rate),
    averagePower: null,
    averageSpeedMps:
      distance !== null && duration !== null && duration > 0
        ? round(distance / duration, 2)
        : null,
    calories: nonNegativeNumber(record.calories),
  };
}

/** Parse one Polar sleep object. */
export function parsePolarSleep(raw: unknown): WearableWellness | null {
  const record = recordValue(raw);
  if (!record) return null;
  const dayKey =
    localDayKey(record.date) ??
    localDayKey(record.sleep_end_time) ??
    localDayKey(record.sleep_start_time);
  if (!dayKey) return null;
  const light = polarDurationSeconds(record.light_sleep) ?? 0;
  const deep = polarDurationSeconds(record.deep_sleep) ?? 0;
  const rem = polarDurationSeconds(record.rem_sleep) ?? 0;
  const total =
    polarDurationSeconds(record.total_sleep_duration) ?? light + deep + rem;
  const score = finiteNumber(record.sleep_score);
  const day = emptyWellness("polar", dayKey);
  day.sleepSeconds = total > 0 ? total : null;
  day.sleepScore = score !== null && score >= 0 && score <= 100 ? round(score, 0) : null;
  return day;
}

/** Parse one Polar daily activity object. */
export function parsePolarDailyActivity(raw: unknown): WearableWellness | null {
  const record = recordValue(raw);
  if (!record) return null;
  const dayKey = localDayKey(record.date) ?? localDayKey(record.start_time);
  if (!dayKey) return null;
  const steps = nonNegativeNumber(record.steps);
  if (steps === null) return null;
  const day = emptyWellness("polar", dayKey);
  day.steps = Math.round(steps);
  return day;
}

/** Parse one Polar physical information object (weight, body fat). */
export function parsePolarPhysical(raw: unknown): WearableWellness | null {
  const record = recordValue(raw);
  if (!record) return null;
  const dayKey =
    localDayKey(record.date) ?? localDayKey(record.measurement_date);
  if (!dayKey) return null;
  const weight = positiveNumber(record.weight);
  const bodyFat = positiveNumber(record.body_fat);
  if (weight === null && bodyFat === null) return null;
  const day = emptyWellness("polar", dayKey);
  day.weightKg = weight !== null ? round(weight, 2) : null;
  day.bodyFatPercent =
    bodyFat !== null && bodyFat <= 100 ? round(bodyFat, 1) : null;
  return day;
}

function mergeWellness(
  target: Map<string, WearableWellness>,
  incoming: WearableWellness | null,
): void {
  if (!incoming) return;
  const existing = target.get(incoming.dayKey);
  if (!existing) {
    target.set(incoming.dayKey, incoming);
    return;
  }
  target.set(incoming.dayKey, {
    ...existing,
    hrv: incoming.hrv ?? existing.hrv,
    restingHeartRate: incoming.restingHeartRate ?? existing.restingHeartRate,
    sleepSeconds: incoming.sleepSeconds ?? existing.sleepSeconds,
    sleepScore: incoming.sleepScore ?? existing.sleepScore,
    steps: incoming.steps ?? existing.steps,
    weightKg: incoming.weightKg ?? existing.weightKg,
    bodyFatPercent: incoming.bodyFatPercent ?? existing.bodyFatPercent,
    readiness: incoming.readiness ?? existing.readiness,
    bodyTemperatureDeviationC:
      incoming.bodyTemperatureDeviationC ?? existing.bodyTemperatureDeviationC,
  });
}

function clampRange(range: WearableRange): WearableRange | null {
  if (!isValidDateKey(range.from) || !isValidDateKey(range.to)) return null;
  if (range.from > range.to) return null;
  const earliest = addDays(range.to, -(POLAR_MAX_DAYS - 1));
  return { from: range.from < earliest ? earliest : range.from, to: range.to };
}

/** Register this zone2 account as a Polar AccessLink user. */
export async function registerPolarUser(
  accessToken: string,
  memberId: string,
  options: Omit<WearableHttpContext, "accessToken"> = {},
): Promise<string> {
  try {
    const payload = await wearablePost(
      "polar",
      { accessToken, ...options },
      "/users",
      { "member-id": memberId },
    );
    const id = recordValue(payload)?.["polar-user-id"];
    if (id === undefined || id === null || String(id).trim() === "") {
      throw new WearableApiError("invalid_response");
    }
    return String(id).trim().slice(0, 128);
  } catch (error) {
    // Polar answers 409 when the member id is already registered and may
    // include the existing polar-user-id in the body.
    if (error instanceof WearableApiError && error.status === 409) {
      const existing = recordValue(error.payload)?.["polar-user-id"];
      if (existing !== undefined && existing !== null && String(existing).trim() !== "") {
        return String(existing).trim().slice(0, 128);
      }
      throw new WearableApiError("unauthorized", 409);
    }
    throw error;
  }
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
    warnings.push(`polar:${label}`);
    return [];
  }
}

export async function pullPolar(
  context: WearableHttpContext & { userId: string | null },
  range: WearableRange,
): Promise<WearablePullResult> {
  const clamped = clampRange(range);
  if (!clamped) return { activities: [], wellness: [], warnings: [] };
  if (!context.userId) {
    throw new WearableApiError("unauthorized", 401);
  }
  const prefix = `/users/${encodeURIComponent(context.userId)}`;
  const warnings: string[] = [];
  const activities: WearableActivity[] = [];
  const wellness = new Map<string, WearableWellness>();
  const days = eachDayKey(clamped.from, clamped.to);

  for (const day of days) {
    if (context.signal?.aborted) break;
    const exercises = await safeSection("exercises", warnings, async () => {
      const payload = await wearableGet("polar", context, `${prefix}/exercises`, {
        date: day,
      });
      return listFrom(payload, ["exercises", "data"]);
    });
    for (const item of exercises) {
      const activity = parsePolarExercise(item);
      if (activity && activity.dayKey >= clamped.from && activity.dayKey <= clamped.to) {
        activities.push(activity);
      }
    }
    const sleeps = await safeSection("sleep", warnings, async () => {
      const payload = await wearableGet("polar", context, `${prefix}/sleep`, {
        date: day,
      });
      return listFrom(payload, ["sleeps", "data"]);
    });
    for (const item of sleeps) mergeWellness(wellness, parsePolarSleep(item));

    const activityDays = await safeSection("activity", warnings, async () => {
      const payload = await wearableGet("polar", context, `${prefix}/activity`, {
        date: day,
      });
      return listFrom(payload, ["activities", "data"]);
    });
    for (const item of activityDays) {
      mergeWellness(wellness, parsePolarDailyActivity(item));
    }

    const physical = await safeSection("physical", warnings, async () => {
      const payload = await wearableGet(
        "polar",
        context,
        `${prefix}/physical-information`,
        { date: day },
      );
      return listFrom(payload, ["physical-informations", "data"]);
    });
    for (const item of physical) mergeWellness(wellness, parsePolarPhysical(item));
  }

  // Keep the requested scope visible to callers that log scopes.
  void POLAR_SCOPE;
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

/** Lightweight Polar API call to confirm the token still works. */
export async function checkPolar(
  context: WearableHttpContext & { userId: string | null },
): Promise<void> {
  if (!context.userId) throw new WearableApiError("unauthorized", 401);
  const today = new Date().toISOString().slice(0, 10);
  await wearableGet(
    "polar",
    context,
    `/users/${encodeURIComponent(context.userId)}/exercises`,
    { date: today },
  );
}
