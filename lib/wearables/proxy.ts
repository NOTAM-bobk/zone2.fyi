/**
 * Wearable-backed answers for the intervals.icu proxy routes. When a session
 * has Polar, Suunto, Withings, Oura, WHOOP, or Concept2 but no intervals.icu, Garmin,
 * Fitbit, COROS, or Wahoo, the Calendar, Activities, Activity detail, and
 * Fitness & wellness pages read the same allowlisted shapes from the workouts
 * and wellness days stored by the sync job.
 */
import { addDays, isValidDateKey } from "@/lib/date-keys";
import type { ProxyTarget } from "@/lib/intervals/proxy-policy";
import type {
  ActivityDetail,
  ActivitySummary,
  ActivityZoneSummary,
  AthleteProfile,
  CalendarEventSummary,
  WellnessDay,
} from "@/lib/intervals/types";
import {
  WEARABLE_PROVIDER_IDS,
  type WearableProviderId,
} from "./catalog";
import {
  getWearableActivity,
  listWearableActivities,
  listWearableWellness,
  type StoredWearableActivity,
} from "./store";
import type { WearableWellness } from "./types";

export type WearableProxyContext = {
  accountId: string;
  accountName?: string | null;
  loadAccountEvents?: () => Promise<CalendarEventSummary[]>;
};

export function wearableActivityId(
  provider: WearableProviderId,
  externalId: string,
): string {
  return `${provider}-${externalId}`;
}

export function parseWearableActivityId(
  id: string | null | undefined,
): { provider: WearableProviderId; externalId: string } | null {
  if (!id) return null;
  for (const provider of WEARABLE_PROVIDER_IDS) {
    const prefix = `${provider}-`;
    if (id.startsWith(prefix) && id.length > prefix.length) {
      return { provider, externalId: id.slice(prefix.length) };
    }
  }
  return null;
}

function round(value: number, digits = 0): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function activityStart(row: StoredWearableActivity): string | null {
  if (row.startsAt) return row.startsAt;
  return row.dayKey ? `${row.dayKey}T00:00:00.000Z` : null;
}

export function toWearableActivitySummary(
  row: StoredWearableActivity,
): ActivitySummary {
  const start = activityStart(row);
  const moving = row.durationSeconds;
  const averageSpeedMps =
    row.averageSpeedMps ??
    (row.distanceMeters !== null && moving !== null && moving > 0
      ? round(row.distanceMeters / moving, 2)
      : null);
  return {
    id: wearableActivityId(row.provider, row.externalId),
    name: row.name,
    startDateLocal: start,
    startDate: start,
    type: row.activityType,
    distanceMeters:
      row.distanceMeters !== null ? round(row.distanceMeters, 1) : null,
    movingTimeSeconds: moving,
    elevationGainMeters:
      row.elevationGainMeters !== null
        ? round(row.elevationGainMeters, 1)
        : null,
    averageSpeedMps,
    averageHeartRate: row.averageHeartRate,
    averageWatts: row.averagePower,
    trainingLoad: null,
    calories: row.calories,
    maxHeartRate: row.maxHeartRate,
    averageCadence: null,
    intensityPercent: null,
    rpe: null,
    feel: null,
    fitness: null,
    fatigue: null,
    carbsUsedGrams: null,
    carbsIngestedGrams: null,
    limited: false,
  };
}

export function toWearableZoneSummary(
  row: StoredWearableActivity,
): ActivityZoneSummary {
  return {
    id: wearableActivityId(row.provider, row.externalId),
    date: row.dayKey,
    type: row.activityType,
    zoneSets: [],
  };
}

export function toWearableActivityDetail(
  row: StoredWearableActivity,
): ActivityDetail {
  const start = activityStart(row);
  const movingTimeSeconds = row.durationSeconds;
  const elapsedTimeSeconds = row.elapsedSeconds ?? row.durationSeconds;
  const distanceMeters =
    row.distanceMeters !== null ? round(row.distanceMeters, 1) : null;
  const averageSpeedMps =
    row.averageSpeedMps ??
    (distanceMeters !== null &&
    movingTimeSeconds !== null &&
    movingTimeSeconds > 0
      ? round(distanceMeters / movingTimeSeconds, 2)
      : null);
  return {
    id: wearableActivityId(row.provider, row.externalId),
    name: row.name,
    description: null,
    startDateLocal: start,
    startDate: start,
    type: row.activityType,
    subType: null,
    trainer: false,
    commute: false,
    race: false,
    limited: false,
    deviceName: null,

    distanceMeters,
    movingTimeSeconds,
    elapsedTimeSeconds,
    elevationGainMeters:
      row.elevationGainMeters !== null
        ? round(row.elevationGainMeters, 1)
        : null,
    elevationLossMeters: null,
    averageSpeedMps,
    maxSpeedMps: null,
    averageHeartRate: row.averageHeartRate,
    maxHeartRate: row.maxHeartRate,
    averageCadence: null,
    maxCadence: null,
    calories: row.calories,
    averageTempC: null,

    hasWeather: false,
    averageWeatherTempC: null,
    averageFeelsLikeC: null,
    averageWindSpeedMps: null,
    averageWindGustMps: null,
    prevailingWindDeg: null,
    averageClouds: null,
    headwindPercent: null,
    tailwindPercent: null,
    maxRain: null,
    maxSnow: null,

    averageWatts: row.averagePower,
    weightedAverageWatts: null,
    maxWatts: null,
    trainingLoad: null,
    intensityPercent: null,
    rpe: null,
    feel: null,
    fitness: null,
    fatigue: null,
    carbsUsedGrams: null,
    carbsIngestedGrams: null,
    pairedEventId: null,
    variabilityIndex: null,
    ftpWatts: null,
    joules: null,
    weightKg: null,

    decouplingPercent: null,
    efficiencyFactor: null,
    trimp: null,
    strainScore: null,
    powerLoad: null,
    hrLoad: null,
    paceLoad: null,

    stanceTimeMs: null,
    verticalOscillationMm: null,
    verticalRatio: null,
    strideLengthMeters: null,
    stanceBalancePercent: null,
    legSpringStiffness: null,
    impactLoadingRate: null,

    zoneSets: [],
  };
}

export function toWearableWellnessDay(row: WearableWellness): WellnessDay {
  return {
    date: row.dayKey,
    restingHeartRate: row.restingHeartRate,
    hrv: row.hrv,
    sleepSeconds: row.sleepSeconds,
    sleepScore: row.sleepScore,
    steps: row.steps,
    weightKg: row.weightKg,
    bodyFatPercent: row.bodyFatPercent,
    ctl: null,
    atl: null,
    rampRate: null,
    readiness: row.readiness,
  };
}

function athleteProfile(context: WearableProxyContext): AthleteProfile {
  return {
    id: "wearable",
    name: context.accountName?.trim() || "Wearable athlete",
    firstName: null,
    lastName: null,
    measurementPreference: null,
    weightKg: null,
    weightPrefLb: null,
    fahrenheit: null,
    timezone: null,
  };
}

function range(target: ProxyTarget): { oldest: string; newest: string } | null {
  const oldest = target.query?.oldest;
  const newest = target.query?.newest;
  if (!oldest || !newest || !isValidDateKey(oldest) || !isValidDateKey(newest)) {
    return null;
  }
  return oldest <= newest
    ? { oldest, newest }
    : { oldest: newest, newest: oldest };
}

function eventsInRange(
  events: CalendarEventSummary[],
  oldest: string,
  newest: string,
): CalendarEventSummary[] {
  return events
    .filter((event) => {
      const date = event.startDateLocal?.slice(0, 10) ?? "";
      return date >= oldest && date <= newest;
    })
    .sort((a, b) =>
      (a.startDateLocal ?? "").localeCompare(b.startDateLocal ?? ""),
    );
}

function summariesInRange(rows: StoredWearableActivity[]): ActivitySummary[] {
  return rows
    .map(toWearableActivitySummary)
    .sort((a, b) =>
      (a.startDateLocal ?? "").localeCompare(b.startDateLocal ?? ""),
    );
}

/** Empty list when the storage tables cannot be read yet. */
async function safeListActivities(
  accountId: string,
  rangeInput?: { oldest?: string; newest?: string },
): Promise<StoredWearableActivity[]> {
  try {
    return await listWearableActivities(accountId, rangeInput);
  } catch {
    return [];
  }
}

async function safeListWellness(
  accountId: string,
  rangeInput?: { oldest?: string; newest?: string },
): Promise<WearableWellness[]> {
  try {
    return await listWearableWellness(accountId, rangeInput);
  } catch {
    return [];
  }
}

/**
 * Build the browser payload for one proxy GET from stored wearable data.
 * Returns null when the route has no wearable equivalent or the item is
 * missing.
 */
export async function buildWearableProxyPayload(
  target: ProxyTarget,
  path: readonly string[],
  context: WearableProxyContext,
): Promise<Record<string, unknown> | null> {
  switch (target.resource) {
    case "athlete":
      return { athlete: athleteProfile(context) };
    case "activities": {
      const r = range(target);
      if (!r) return null;
      const rows = await safeListActivities(context.accountId, r);
      return {
        activities: summariesInRange(
          rows.filter(
            (row) => row.dayKey >= r.oldest && row.dayKey <= r.newest,
          ),
        ),
      };
    }
    case "activityZones": {
      const r = range(target);
      if (!r) return null;
      const rows = await safeListActivities(context.accountId, r);
      return {
        activities: rows
          .filter((row) => row.dayKey >= r.oldest && row.dayKey <= r.newest)
          .map(toWearableZoneSummary),
      };
    }
    case "events": {
      const r = range(target);
      if (!r) return null;
      const saved = context.loadAccountEvents
        ? await context.loadAccountEvents().catch(() => [])
        : [];
      return { events: eventsInRange(saved, r.oldest, r.newest) };
    }
    case "wellness": {
      const date = path[3];
      if (!date || !isValidDateKey(date)) return null;
      const rows = await safeListWellness(context.accountId, {
        oldest: date,
        newest: date,
      });
      const day = rows.find((row) => row.dayKey === date) ?? null;
      return { wellness: day ? toWearableWellnessDay(day) : null };
    }
    case "wellnessRange": {
      const r = range(target);
      if (!r) return null;
      const rows = await safeListWellness(context.accountId, r);
      return {
        wellness: rows
          .filter((row) => row.dayKey >= r.oldest && row.dayKey <= r.newest)
          .map(toWearableWellnessDay),
      };
    }
    case "sportSettings":
      return { sportSettings: [] };
    case "athleteCurves":
      // Stored workout summaries have no stream curves.
      return { curves: [] };
    case "activityDetail": {
      const parsed = parseWearableActivityId(path[1]);
      if (!parsed) return null;
      const row = await getWearableActivity(
        context.accountId,
        parsed.provider,
        parsed.externalId,
      ).catch(() => null);
      if (!row) return null;
      return { activity: toWearableActivityDetail(row) };
    }
    case "activityIntervals": {
      const parsed = parseWearableActivityId(path[1]);
      if (!parsed) return null;
      const row = await getWearableActivity(
        context.accountId,
        parsed.provider,
        parsed.externalId,
      ).catch(() => null);
      if (!row) return null;
      return { intervals: [] };
    }
    case "activityStreams":
      // Synced summary rows do not include streams.
      return null;
    case "activitiesAround": {
      const parsed = parseWearableActivityId(target.query?.activity_id);
      if (!parsed) return null;
      const center = await getWearableActivity(
        context.accountId,
        parsed.provider,
        parsed.externalId,
      ).catch(() => null);
      if (!center || !center.dayKey) return null;
      const rows = await safeListActivities(context.accountId, {
        oldest: addDays(center.dayKey, -60),
        newest: addDays(center.dayKey, 60),
      });
      const list = summariesInRange(rows);
      const id = wearableActivityId(center.provider, center.externalId);
      const index = list.findIndex((activity) => activity.id === id);
      const from = Math.max(0, index - 15);
      return { activities: list.slice(from, index >= 0 ? from + 30 : 30) };
    }
  }
  return null;
}
