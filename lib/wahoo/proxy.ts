/**
 * Wahoo-backed answers for the intervals.icu proxy routes. When a session has
 * Wahoo but not intervals.icu, Garmin, Fitbit, or COROS, the Calendar,
 * Activities, Activity detail, and Fitness pages read the same allowlisted
 * shapes from the workout summaries imported by the Wahoo webhook.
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
  getWahooActivity,
  listWahooActivities,
  type WahooStoredActivity,
} from "./store";

export type WahooProxyContext = {
  accountId: string;
  accountName?: string | null;
  loadAccountEvents?: () => Promise<CalendarEventSummary[]>;
};

export function wahooActivityId(wahooWorkoutId: string): string {
  return `wahoo-${wahooWorkoutId}`;
}

export function parseWahooActivityId(
  id: string | null | undefined,
): string | null {
  const match = /^wahoo-(\d{1,32})$/.exec(id ?? "");
  return match ? match[1]! : null;
}

function round(value: number, digits = 0): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function activityStart(row: WahooStoredActivity): string | null {
  if (row.startsAt) return row.startsAt;
  return row.dayKey ? `${row.dayKey}T00:00:00.000Z` : null;
}

export function toWahooActivitySummary(row: WahooStoredActivity): ActivitySummary {
  const start = activityStart(row);
  const moving = row.durationSeconds;
  const averageSpeedMps =
    row.averageSpeedMps ??
    (row.distanceMeters !== null && moving !== null && moving > 0
      ? round(row.distanceMeters / moving, 2)
      : null);
  return {
    id: wahooActivityId(row.wahooWorkoutId),
    name: row.name,
    startDateLocal: start,
    startDate: start,
    type: row.activityType,
    distanceMeters:
      row.distanceMeters !== null ? round(row.distanceMeters, 1) : null,
    movingTimeSeconds: moving,
    elevationGainMeters:
      row.elevationGainMeters !== null ? round(row.elevationGainMeters, 1) : null,
    averageSpeedMps,
    averageHeartRate: row.averageHeartRate,
    averageWatts: row.averagePower,
    trainingLoad: null,
    calories: row.calories,
    maxHeartRate: null,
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

export function toWahooZoneSummary(row: WahooStoredActivity): ActivityZoneSummary {
  return {
    id: wahooActivityId(row.wahooWorkoutId),
    date: row.dayKey,
    type: row.activityType,
    zoneSets: [],
  };
}

export function toWahooActivityDetail(row: WahooStoredActivity): ActivityDetail {
  const start = activityStart(row);
  const movingTimeSeconds = row.durationSeconds;
  const elapsedTimeSeconds = row.elapsedSeconds ?? row.durationSeconds;
  const distanceMeters =
    row.distanceMeters !== null ? round(row.distanceMeters, 1) : null;
  const averageSpeedMps =
    row.averageSpeedMps ??
    (distanceMeters !== null && movingTimeSeconds !== null && movingTimeSeconds > 0
      ? round(distanceMeters / movingTimeSeconds, 2)
      : null);
  return {
    id: wahooActivityId(row.wahooWorkoutId),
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
      row.elevationGainMeters !== null ? round(row.elevationGainMeters, 1) : null,
    elevationLossMeters: null,
    averageSpeedMps,
    maxSpeedMps: null,
    averageHeartRate: row.averageHeartRate,
    maxHeartRate: null,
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

function athleteProfile(context: WahooProxyContext): AthleteProfile {
  return {
    id: "wahoo",
    name: context.accountName?.trim() || "Wahoo athlete",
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
  return oldest <= newest ? { oldest, newest } : { oldest: newest, newest: oldest };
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

function summariesInRange(rows: WahooStoredActivity[]): ActivitySummary[] {
  return rows
    .filter((row) => row.dayKey !== null)
    .map(toWahooActivitySummary)
    .sort((a, b) => (a.startDateLocal ?? "").localeCompare(b.startDateLocal ?? ""));
}

/**
 * Build the browser payload for one proxy GET from imported Wahoo activities.
 * Returns null when the route has no Wahoo equivalent or the item is missing.
 */
export async function buildWahooProxyPayload(
  target: ProxyTarget,
  path: readonly string[],
  context: WahooProxyContext,
): Promise<Record<string, unknown> | null> {
  switch (target.resource) {
    case "athlete":
      return { athlete: athleteProfile(context) };
    case "activities": {
      const r = range(target);
      if (!r) return null;
      const rows = await listWahooActivities(context.accountId, r);
      return { activities: summariesInRange(rows) };
    }
    case "activityZones": {
      const r = range(target);
      if (!r) return null;
      const rows = await listWahooActivities(context.accountId, r);
      return {
        activities: rows
          .filter(
            (row) => row.dayKey !== null && row.dayKey >= r.oldest && row.dayKey <= r.newest,
          )
          .map(toWahooZoneSummary),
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
    case "wellness":
      return { wellness: null };
    case "wellnessRange":
      return { wellness: [] as WellnessDay[] };
    case "sportSettings":
      return { sportSettings: [] };
    case "athleteCurves":
      // Imported workout summaries have no stream curves.
      return { curves: [] };
    case "activityDetail": {
      const workoutId = parseWahooActivityId(path[1]);
      if (!workoutId) return null;
      const row = await getWahooActivity(context.accountId, workoutId);
      if (!row) return null;
      return { activity: toWahooActivityDetail(row) };
    }
    case "activityIntervals": {
      const workoutId = parseWahooActivityId(path[1]);
      if (!workoutId) return null;
      const row = await getWahooActivity(context.accountId, workoutId);
      if (!row) return null;
      return { intervals: [] };
    }
    case "activityStreams":
      // Wahoo webhook summaries do not include streams.
      return null;
    case "activitiesAround": {
      const workoutId = parseWahooActivityId(target.query?.activity_id);
      if (!workoutId) return null;
      const center = await getWahooActivity(context.accountId, workoutId);
      if (!center || !center.dayKey) return null;
      const rows = await listWahooActivities(context.accountId, {
        oldest: addDays(center.dayKey, -60),
        newest: addDays(center.dayKey, 60),
      });
      const list = summariesInRange(rows);
      const id = wahooActivityId(center.wahooWorkoutId);
      const index = list.findIndex((activity) => activity.id === id);
      const from = Math.max(0, index - 15);
      return { activities: list.slice(from, index >= 0 ? from + 30 : 30) };
    }
  }
  return null;
}
