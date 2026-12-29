/**
 * COROS-backed answers for the intervals.icu proxy routes. When a session has
 * COROS but not intervals.icu, Garmin, or Fitbit, the Calendar, Activities,
 * Activity detail and Fitness pages read the same allowlisted shapes, built
 * from COROS MCP tools.
 */
import { addDays, isValidDateKey, type DateKey } from "@/lib/date-keys";
import type { ProxyTarget } from "@/lib/intervals/proxy-policy";
import type {
  ActivityDetail,
  ActivityInterval,
  ActivitySummary,
  ActivityZoneSummary,
  AthleteProfile,
  CalendarEventSummary,
  WellnessDay,
} from "@/lib/intervals/types";
import { TtlCache } from "@/lib/server-cache";
import {
  callCorosTool,
  type CorosMcpConfig,
  type CorosMcpFetchOptions,
  type CorosToolResult,
} from "./client";
import { CorosMcpError } from "./errors";
import {
  isCorosEmptyText,
  parseCorosActivitySummary,
  parseCorosDailyHealth,
  parseCorosLapData,
  parseCorosSleepHrv,
  parseCorosSleepOverview,
  parseCorosSportRecords,
  type CorosActivitySummary,
  type CorosHealthDay,
  type CorosHrvDay,
  type CorosLap,
  type CorosLapGroup,
  type CorosSleepDay,
  type CorosSportRecord,
} from "./parse";
import { compactCorosDate } from "./workout";

/** Activity records are read for at most the last three years. */
const MAX_RECORDS_DAYS = 1_095;
/** Daily health data and sleep cover at most the last year of a range. */
const MAX_WELLNESS_DAYS = 366;
/** Date window per COROS query, to keep replies small. */
const READ_WINDOW_DAYS = 90;

const RECORDS_TTL_MS = 15 * 60 * 1_000;
const EMPTY_TTL_MS = 2 * 60 * 1_000;
const WELLNESS_TTL_MS = 10 * 60 * 1_000;

const recordsCache = new TtlCache<CorosSportRecord[]>({ maxEntries: 100 });
const wellnessCache = new TtlCache<WellnessDay[]>({ maxEntries: 100 });

/** Drop cached COROS read windows (used by tests). */
export function clearCorosReadCaches(): void {
  recordsCache.clear();
  wellnessCache.clear();
}

const cacheKeyEncoder = new TextEncoder();

/** Cache key for one COROS connection; the access token is never a map key. */
async function cacheUserKey(accessToken: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    cacheKeyEncoder.encode(accessToken),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export type CorosProxyContext = {
  accessToken: string;
  mcpUrl: string;
  accountName?: string | null;
  loadAccountEvents?: () => Promise<CalendarEventSummary[]>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

type ReadOptions = { bypassCache?: boolean };

function round(value: number, digits = 0): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function utcTodayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function range(target: ProxyTarget): { oldest: string; newest: string } | null {
  const oldest = target.query?.oldest;
  const newest = target.query?.newest;
  if (!oldest || !newest || !isValidDateKey(oldest) || !isValidDateKey(newest)) {
    return null;
  }
  return oldest <= newest ? { oldest, newest } : { oldest: newest, newest: oldest };
}

function resultText(result: CorosToolResult | null): string | null {
  if (!result || result.isError) return null;
  return result.text;
}

/**
 * Call a COROS tool. By default a tool error is thrown so a changed COROS
 * contract shows up as an error instead of an empty page. Optional tools
 * (device details, sleep extras) fall back to null when COROS does not
 * offer them or rejects them.
 */
async function callTool(
  config: CorosMcpConfig,
  name: string,
  args: Record<string, unknown>,
  fetchOptions: CorosMcpFetchOptions,
  options: { optional?: boolean } = {},
): Promise<CorosToolResult | null> {
  try {
    const result = await callCorosTool(config, name, args, fetchOptions);
    if (result.isError && !options.optional) {
      throw new CorosMcpError("rpc", "COROS reported a tool failure.", result.text);
    }
    return result;
  } catch (error) {
    if (
      options.optional &&
      error instanceof CorosMcpError &&
      (error.kind === "not_found" ||
        error.kind === "protocol" ||
        error.kind === "rpc")
    ) {
      return null;
    }
    throw error;
  }
}

function fetchOptionsFor(context: CorosProxyContext): CorosMcpFetchOptions {
  return { fetchImpl: context.fetchImpl, timeoutMs: context.timeoutMs };
}

function configFor(context: CorosProxyContext): CorosMcpConfig {
  return { mcpUrl: context.mcpUrl, accessToken: context.accessToken };
}

/* -------------------------------------------------------------------------- */
/* Sport type mapping                                                         */
/* -------------------------------------------------------------------------- */

/** Map COROS sport codes (with a label fallback) to intervals.icu type names. */
export function corosSportTypeToIntervals(
  sportType: number,
  label?: string | null,
): string {
  const exact: Record<number, string> = {
    100: "Run",
    101: "Run",
    102: "TrailRun",
    103: "Run",
    200: "Ride",
    201: "VirtualRide",
    202: "VirtualRide",
    203: "EBikeRide",
    204: "GravelRide",
    205: "MountainBikeRide",
    299: "Ride",
    300: "OpenWaterSwim",
    301: "Swim",
    402: "WeightTraining",
    900: "Walk",
    901: "Hike",
    904: "Yoga",
    10000: "Workout",
  };
  if (exact[sportType]) return exact[sportType]!;
  const key = (label ?? "").trim().toLowerCase();
  if (key) {
    if (key.includes("trail")) return "TrailRun";
    if (key.includes("track") && key.includes("run")) return "Run";
    if (key.includes("triathlon")) return "Workout";
    if (key.includes("run") || key.includes("jog")) return "Run";
    if (key.includes("gravel")) return "GravelRide";
    if (key.includes("mountain") && (key.includes("bike") || key.includes("bik"))) {
      return "MountainBikeRide";
    }
    if (key.includes("e-bike") || key.includes("ebike") || key.includes("e-bik")) {
      return "EBikeRide";
    }
    if (key.includes("virtual") && (key.includes("rid") || key.includes("cycl"))) {
      return "VirtualRide";
    }
    if (key.includes("indoor") && (key.includes("rid") || key.includes("cycl"))) {
      return "VirtualRide";
    }
    if (key.includes("rid") || key.includes("cycl") || key.includes("bik")) {
      return "Ride";
    }
    if (key.includes("open water") && key.includes("swim")) return "OpenWaterSwim";
    if (key.includes("swim")) return "Swim";
    if (key.includes("hike") || key.includes("hiking")) return "Hike";
    if (key.includes("walk")) return "Walk";
    if (key.includes("yoga")) return "Yoga";
    if (key.includes("strength") || key.includes("weight")) return "WeightTraining";
    if (key.includes("row")) return "Rowing";
    if (key.includes("ski") && key.includes("nordic")) return "NordicSki";
    if (key.includes("ski")) return "AlpineSki";
    if (key.includes("tennis")) return "Tennis";
    if (key.includes("soccer") || key.includes("football")) return "Soccer";
    if (key.includes("golf")) return "Golf";
    if (key.includes("box")) return "Boxing";
    if (key.includes("climb")) return "RockClimbing";
  }
  if (sportType >= 100 && sportType < 110) return "Run";
  if (sportType >= 200 && sportType < 300) return "Ride";
  if (sportType >= 300 && sportType < 400) return "Swim";
  if (sportType >= 400 && sportType < 500) return "WeightTraining";
  if (sportType >= 900 && sportType < 1000) return "Walk";
  return "Workout";
}

function activityNameFor(record: CorosSportRecord, type: string): string {
  const label = record.sportLabel?.trim();
  if (label && !/^sport\b/i.test(label)) return label;
  const spaced = type.replace(/([a-z])([A-Z])/g, "$1 $2");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

/* -------------------------------------------------------------------------- */
/* Activity records                                                           */
/* -------------------------------------------------------------------------- */

/** Stable activity ID that carries the COROS label, sport, and date. */
export function corosActivityId(
  record: Pick<CorosSportRecord, "labelId" | "sportType" | "date">,
): string {
  return `cr${record.labelId}-${record.sportType}-${record.date.replace(/-/g, "")}`;
}

export function parseCorosActivityId(
  id: string | null | undefined,
): { labelId: string; sportType: number; date: DateKey } | null {
  const match = /^cr(\d{1,22})-(\d{1,5})-(\d{8})$/.exec(id ?? "");
  if (!match) return null;
  const raw = match[3]!;
  const date = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  if (!isValidDateKey(date)) return null;
  return { labelId: match[1]!, sportType: Number(match[2]), date };
}

async function fetchRecordsWindow(
  config: CorosMcpConfig,
  start: DateKey,
  end: DateKey,
  fetchOptions: CorosMcpFetchOptions,
): Promise<CorosSportRecord[]> {
  const result = await callTool(
    config,
    "querySportRecords",
    {
      startDate: compactCorosDate(start),
      endDate: compactCorosDate(end),
      sportTypeCodes: [65535],
      limit: 200,
    },
    fetchOptions,
  );
  const text = resultText(result);
  if (text === null || isCorosEmptyText(text)) return [];
  return parseCorosSportRecords(text);
}

async function loadRecords(
  config: CorosMcpConfig,
  oldest: string,
  newest: string,
  fetchOptions: CorosMcpFetchOptions,
): Promise<CorosSportRecord[]> {
  const floor = addDays(newest, -(MAX_RECORDS_DAYS - 1));
  const start = oldest < floor ? floor : oldest;
  if (start > newest) return [];
  const seen = new Map<string, CorosSportRecord>();
  for (
    let windowStart = start;
    windowStart <= newest;
    windowStart = addDays(windowStart, READ_WINDOW_DAYS)
  ) {
    const windowEndRaw = addDays(windowStart, READ_WINDOW_DAYS - 1);
    const windowEnd = windowEndRaw > newest ? newest : windowEndRaw;
    const records = await fetchRecordsWindow(
      config,
      windowStart,
      windowEnd,
      fetchOptions,
    );
    for (const record of records) {
      if (!seen.has(record.labelId)) seen.set(record.labelId, record);
    }
  }
  return [...seen.values()].sort(
    (a, b) =>
      (a.startTimestamp ?? 0) - (b.startTimestamp ?? 0) ||
      a.labelId.localeCompare(b.labelId),
  );
}

async function recordsInRange(
  context: CorosProxyContext,
  oldest: string,
  newest: string,
  options: ReadOptions,
): Promise<CorosSportRecord[]> {
  if (!isValidDateKey(oldest) || !isValidDateKey(newest) || oldest > newest) {
    return [];
  }
  // Allow one day ahead of UTC for accounts in timezones ahead of UTC.
  const upper = addDays(utcTodayKey(), 1);
  const end = newest > upper ? upper : newest;
  if (oldest > end) return [];
  const userKey = await cacheUserKey(context.accessToken);
  const key = `${userKey}|${context.mcpUrl}|${oldest}|${end}`;
  if (!options.bypassCache) {
    const cached = recordsCache.get(key);
    if (cached) return cached;
  }
  const records = await loadRecords(
    configFor(context),
    oldest,
    end,
    fetchOptionsFor(context),
  );
  recordsCache.set(key, records, records.length === 0 ? EMPTY_TTL_MS : RECORDS_TTL_MS);
  return records;
}

/* -------------------------------------------------------------------------- */
/* Payload mapping                                                            */
/* -------------------------------------------------------------------------- */

export function toCorosActivitySummary(record: CorosSportRecord): ActivitySummary {
  const type = corosSportTypeToIntervals(record.sportType, record.sportLabel);
  const moving = record.durationSeconds > 0 ? record.durationSeconds : null;
  const startDate =
    record.startTimestamp !== null
      ? new Date(record.startTimestamp * 1_000).toISOString()
      : `${record.date}T00:00:00.000Z`;
  return {
    id: corosActivityId(record),
    name: activityNameFor(record, type),
    startDateLocal: startDate,
    startDate,
    type,
    distanceMeters: record.distanceMeters > 0 ? round(record.distanceMeters, 1) : null,
    movingTimeSeconds: moving,
    elevationGainMeters: null,
    averageSpeedMps:
      record.distanceMeters > 0 && moving !== null
        ? round(record.distanceMeters / moving, 2)
        : null,
    averageHeartRate: record.averageHeartrate,
    averageWatts: null,
    trainingLoad: null,
    calories: record.calories,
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

function summariesFrom(records: CorosSportRecord[]): ActivitySummary[] {
  return records
    .map(toCorosActivitySummary)
    .sort((a, b) =>
      (a.startDateLocal ?? "").localeCompare(b.startDateLocal ?? ""),
    );
}

export function toCorosZoneSummary(record: CorosSportRecord): ActivityZoneSummary {
  return {
    id: corosActivityId(record),
    date: record.date,
    type: corosSportTypeToIntervals(record.sportType, record.sportLabel),
    zoneSets: [],
  };
}

const EMPTY_ACTIVITY_SUMMARY: CorosActivitySummary = {
  durationSeconds: null,
  distanceMeters: null,
  averagePaceSecPerKm: null,
  averageHeartrate: null,
  maxHeartrate: null,
  calories: null,
  elevationGainMeters: null,
  averageCadence: null,
  averagePower: null,
  trainingLoad: null,
  deviceName: null,
  location: null,
  title: null,
  weatherTempC: null,
};

/** Build the activity detail shape from a record and COROS summary text. */
export function toCorosActivityDetail(
  record: CorosSportRecord,
  summary: CorosActivitySummary = EMPTY_ACTIVITY_SUMMARY,
): ActivityDetail {
  const type = corosSportTypeToIntervals(record.sportType, record.sportLabel);
  const movingTimeSeconds =
    summary.durationSeconds ?? (record.durationSeconds > 0 ? record.durationSeconds : null);
  const distanceMeters =
    summary.distanceMeters ?? (record.distanceMeters > 0 ? record.distanceMeters : null);
  const averageSpeedMps =
    distanceMeters !== null && movingTimeSeconds !== null && movingTimeSeconds > 0
      ? round(distanceMeters / movingTimeSeconds, 2)
      : null;
  const startDate =
    record.startTimestamp !== null
      ? new Date(record.startTimestamp * 1_000).toISOString()
      : `${record.date}T00:00:00.000Z`;
  const elapsedTimeSeconds =
    record.startTimestamp !== null &&
    record.endTimestamp !== null &&
    record.endTimestamp > record.startTimestamp
      ? record.endTimestamp - record.startTimestamp
      : movingTimeSeconds;
  const averageHeartRate = summary.averageHeartrate ?? record.averageHeartrate;
  const calories = summary.calories ?? record.calories;
  return {
    id: corosActivityId(record),
    name: activityNameFor(record, type),
    description: null,
    startDateLocal: startDate,
    startDate,
    type,
    subType: null,
    trainer: false,
    commute: false,
    race: false,
    limited: false,
    deviceName: summary.deviceName,

    distanceMeters: distanceMeters !== null ? round(distanceMeters, 1) : null,
    movingTimeSeconds,
    elapsedTimeSeconds,
    elevationGainMeters:
      summary.elevationGainMeters !== null ? round(summary.elevationGainMeters, 1) : null,
    elevationLossMeters: null,
    averageSpeedMps,
    maxSpeedMps: null,
    averageHeartRate,
    maxHeartRate: summary.maxHeartrate,
    averageCadence:
      summary.averageCadence !== null ? round(summary.averageCadence, 1) : null,
    maxCadence: null,
    calories: calories !== null ? round(calories) : null,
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

    averageWatts:
      summary.averagePower !== null ? round(summary.averagePower, 1) : null,
    weightedAverageWatts: null,
    maxWatts: null,
    trainingLoad: summary.trainingLoad,
    intensityPercent: null,
    rpe: null,
    feel: null,
    fitness: null,
    fatigue: null,
    carbsUsedGrams: null,
    carbsIngestedGrams: null,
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

/**
 * Pick the lap group that best matches the activity, and whether its distance
 * values are centimeters (current COROS replies) or meters.
 */
export function pickCorosLapGroup(
  groups: readonly CorosLapGroup[],
  knownDistanceMeters: number,
): { laps: CorosLap[]; distanceScale: 1 | 100 } | null {
  const candidates = groups.filter((group) => group.laps.length > 0);
  if (candidates.length === 0) return null;
  let best: { laps: CorosLap[]; distanceScale: 1 | 100; error: number } | null = null;
  for (const group of candidates) {
    const total = group.laps.reduce((sum, lap) => sum + lap.distance, 0);
    const totalTime = group.laps.reduce((sum, lap) => sum + lap.timeSeconds, 0);
    let distanceScale: 1 | 100 = 1;
    if (knownDistanceMeters > 0 && total > 0) {
      const errorMeters = Math.abs(total - knownDistanceMeters) / knownDistanceMeters;
      const errorCm = Math.abs(total / 100 - knownDistanceMeters) / knownDistanceMeters;
      distanceScale = errorCm + 0.05 < errorMeters ? 100 : 1;
    } else if (total > 0 && totalTime > 0) {
      const speedMeters = total / totalTime;
      const speedCm = total / 100 / totalTime;
      if (speedMeters > 12 && speedCm >= 0.3 && speedCm <= 12) distanceScale = 100;
    }
    const error =
      knownDistanceMeters > 0 && total > 0
        ? Math.abs(total / distanceScale - knownDistanceMeters) / knownDistanceMeters
        : 0;
    if (
      !best ||
      error < best.error - 0.02 ||
      (Math.abs(error - best.error) <= 0.02 && group.laps.length > best.laps.length)
    ) {
      best = { laps: group.laps, distanceScale, error };
    }
  }
  return best ? { laps: best.laps, distanceScale: best.distanceScale } : null;
}

/** Convert parsed COROS laps into the app's activity interval rows. */
export function toCorosActivityIntervals(
  record: CorosSportRecord,
  groups: readonly CorosLapGroup[],
): ActivityInterval[] {
  const chosen = pickCorosLapGroup(groups, record.distanceMeters);
  if (!chosen) return [];
  let elapsed = 0;
  return chosen.laps.map((lap, position) => {
    const meters = lap.distance / chosen.distanceScale;
    const time = lap.timeSeconds > 0 ? lap.timeSeconds : null;
    const start = elapsed;
    if (time !== null) elapsed += time;
    return {
      id: String(position + 1),
      type: null,
      label: `Lap ${lap.index}`,
      startIndex: null,
      endIndex: null,
      startTimeSeconds: round(start),
      endTimeSeconds: time !== null ? round(elapsed) : null,
      movingTimeSeconds: time !== null ? round(time) : null,
      elapsedTimeSeconds: time !== null ? round(time) : null,
      distanceMeters: meters > 0 ? round(meters, 1) : null,
      averageSpeedMps: meters > 0 && time !== null ? round(meters / time, 2) : null,
      averageWatts: lap.avgPower !== null ? round(lap.avgPower, 1) : null,
      weightedAverageWatts: null,
      averageHeartRate: lap.avgHr,
      maxHeartRate: lap.maxHr,
      averageCadence: lap.avgCadence !== null ? round(lap.avgCadence, 1) : null,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Wellness                                                                   */
/* -------------------------------------------------------------------------- */

function mergeWellnessDays(
  from: DateKey,
  to: DateKey,
  health: readonly CorosHealthDay[],
  sleep: readonly CorosSleepDay[],
  hrv: readonly CorosHrvDay[],
): WellnessDay[] {
  const healthByDate = new Map(health.map((day) => [day.date, day]));
  const sleepByDate = new Map(sleep.map((day) => [day.date, day]));
  const hrvByDate = new Map(hrv.map((day) => [day.date, day]));
  const days: WellnessDay[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const healthDay = healthByDate.get(day);
    const sleepDay = sleepByDate.get(day);
    const hrvDay = hrvByDate.get(day);
    const restingHeartRate = healthDay?.restingHeartRate ?? null;
    const hrvMs = hrvDay?.hrvMs ?? healthDay?.hrv ?? null;
    const sleepSeconds = sleepDay?.sleepSeconds ?? null;
    const sleepScore = sleepDay?.sleepScore ?? null;
    const steps = healthDay?.steps ?? null;
    const weightKg = healthDay?.weightKg ?? null;
    if (
      restingHeartRate === null &&
      hrvMs === null &&
      sleepSeconds === null &&
      sleepScore === null &&
      steps === null &&
      weightKg === null
    ) {
      continue;
    }
    days.push({
      date: day,
      restingHeartRate,
      hrv: hrvMs,
      sleepSeconds,
      sleepScore,
      steps,
      weightKg,
      ctl: null,
      atl: null,
      rampRate: null,
      readiness: null,
    });
  }
  return days;
}

async function fetchWellnessWindow(
  config: CorosMcpConfig,
  start: DateKey,
  end: DateKey,
  fetchOptions: CorosMcpFetchOptions,
): Promise<{ days: WellnessDay[]; firstError: unknown }> {
  const args = { startDate: compactCorosDate(start), endDate: compactCorosDate(end) };
  // Daily health carries steps, resting heart rate, and calories, so a
  // failure there must surface. Sleep extras are optional: keep whatever
  // arrives and only fail when nothing at all loaded.
  const [healthResult, sleepResult, hrvResult] = await Promise.allSettled([
    callTool(config, "queryDailyHealthData", { ...args, metrics: "all" }, fetchOptions),
    callTool(config, "querySleepOverview", args, fetchOptions, { optional: true }),
    callTool(config, "querySleepHrv", args, fetchOptions, { optional: true }),
  ]);
  const rethrowAuth = (error: unknown) => {
    if (
      error instanceof CorosMcpError &&
      (error.kind === "unauthorized" ||
        error.kind === "forbidden" ||
        error.kind === "rate_limited")
    ) {
      throw error;
    }
  };
  if (healthResult.status === "rejected") {
    rethrowAuth(healthResult.reason);
    throw healthResult.reason;
  }
  let firstError: unknown = null;
  const parse = <T,>(
    settled: PromiseSettledResult<CorosToolResult | null>,
    parser: (text: string) => T[],
  ): T[] => {
    if (settled.status === "rejected") {
      rethrowAuth(settled.reason);
      if (firstError === null) firstError = settled.reason;
      return [];
    }
    const text = resultText(settled.value);
    if (text === null || isCorosEmptyText(text)) return [];
    return parser(text);
  };
  const health = parse(healthResult, parseCorosDailyHealth);
  const sleep = parse(sleepResult, parseCorosSleepOverview);
  const hrv = parse(hrvResult, parseCorosSleepHrv);
  return { days: mergeWellnessDays(start, end, health, sleep, hrv), firstError };
}

async function wellnessRange(
  context: CorosProxyContext,
  oldest: string,
  newest: string,
  options: ReadOptions,
): Promise<WellnessDay[]> {
  if (!isValidDateKey(oldest) || !isValidDateKey(newest) || oldest > newest) {
    return [];
  }
  const upper = addDays(utcTodayKey(), 1);
  const end = newest > upper ? upper : newest;
  const earliest = addDays(end, -(MAX_WELLNESS_DAYS - 1));
  const start = oldest < earliest ? earliest : oldest;
  if (start > end) return [];

  const userKey = await cacheUserKey(context.accessToken);
  const key = `${userKey}|${context.mcpUrl}|${start}|${end}`;
  if (!options.bypassCache) {
    const cached = wellnessCache.get(key);
    if (cached) return cached;
  }
  const config = configFor(context);
  const fetchOptions = fetchOptionsFor(context);
  const daysByDate = new Map<string, WellnessDay>();
  let firstError: unknown = null;
  for (
    let windowStart = start;
    windowStart <= end;
    windowStart = addDays(windowStart, READ_WINDOW_DAYS)
  ) {
    const windowEndRaw = addDays(windowStart, READ_WINDOW_DAYS - 1);
    const windowEnd = windowEndRaw > end ? end : windowEndRaw;
    const { days, firstError: windowError } = await fetchWellnessWindow(
      config,
      windowStart,
      windowEnd,
      fetchOptions,
    );
    if (firstError === null && windowError !== null) firstError = windowError;
    for (const day of days) daysByDate.set(day.date, day);
  }
  if (daysByDate.size === 0 && firstError !== null) throw firstError;
  const days = [...daysByDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  wellnessCache.set(key, days, days.length === 0 ? EMPTY_TTL_MS : WELLNESS_TTL_MS);
  return days;
}

/* -------------------------------------------------------------------------- */
/* Profile and events                                                         */
/* -------------------------------------------------------------------------- */

function athleteProfile(context: CorosProxyContext): AthleteProfile {
  const name = context.accountName?.trim() || "COROS athlete";
  const [firstName, ...rest] = name.split(/\s+/);
  return {
    id: "coros",
    name,
    firstName: firstName ?? null,
    lastName: rest.length > 0 ? rest.join(" ") : null,
    measurementPreference: null,
    weightKg: null,
    weightPrefLb: null,
    fahrenheit: null,
    timezone: null,
  };
}

function eventsInRange(
  events: CalendarEventSummary[],
  oldest: string,
  newest: string,
): CalendarEventSummary[] {
  return events
    .filter((event) => {
      const date = event.startDateLocal?.slice(0, 10) ?? "";
      return isValidDateKey(date) && date >= oldest && date <= newest;
    })
    .sort((a, b) => (a.startDateLocal ?? "").localeCompare(b.startDateLocal ?? ""));
}

async function resolveRecord(
  context: CorosProxyContext,
  parsed: { labelId: string; sportType: number; date: DateKey },
  options: ReadOptions,
): Promise<CorosSportRecord> {
  const records = await recordsInRange(context, parsed.date, parsed.date, options);
  const found = records.find((record) => record.labelId === parsed.labelId);
  if (found) return found;
  return {
    labelId: parsed.labelId,
    sportType: parsed.sportType,
    sportLabel: null,
    date: parsed.date,
    startTimestamp: null,
    endTimestamp: null,
    durationSeconds: 0,
    distanceMeters: 0,
    averagePaceSecPerKm: null,
    averageHeartrate: null,
    calories: null,
    location: null,
    latitude: null,
    longitude: null,
  };
}

/**
 * Build the browser payload for one proxy GET from COROS. Returns null when
 * the route has no COROS equivalent or the item does not exist.
 */
export async function buildCorosProxyPayload(
  target: ProxyTarget,
  path: readonly string[],
  context: CorosProxyContext,
  options: ReadOptions = {},
): Promise<Record<string, unknown> | null> {
  const config = configFor(context);
  const fetchOptions = fetchOptionsFor(context);
  switch (target.resource) {
    case "athlete":
      return { athlete: athleteProfile(context) };
    case "activities": {
      const r = range(target);
      if (!r) return null;
      const records = await recordsInRange(context, r.oldest, r.newest, options);
      const activities = summariesFrom(records).filter((activity) => {
        const date = activity.startDateLocal?.slice(0, 10) ?? "";
        return date >= r.oldest && date <= r.newest;
      });
      return { activities };
    }
    case "activityZones": {
      const r = range(target);
      if (!r) return null;
      const records = await recordsInRange(context, r.oldest, r.newest, options);
      return {
        activities: records
          .filter((record) => record.date >= r.oldest && record.date <= r.newest)
          .map(toCorosZoneSummary),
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
      const [day] = await wellnessRange(context, date, date, options);
      return { wellness: day ?? null };
    }
    case "wellnessRange": {
      const r = range(target);
      if (!r) return null;
      return { wellness: await wellnessRange(context, r.oldest, r.newest, options) };
    }
    case "sportSettings":
      return { sportSettings: [] };
    case "athleteCurves":
      // COROS MCP has no stream curves; uploaded files still merge in the route.
      return { curves: [] };
    case "activitiesAround": {
      const parsed = parseCorosActivityId(target.query?.activity_id);
      if (!parsed) return null;
      const center = await resolveRecord(context, parsed, options);
      const list = summariesFrom(
        await recordsInRange(
          context,
          addDays(center.date, -60),
          addDays(center.date, 60),
          options,
        ),
      );
      const id = corosActivityId(center);
      const index = list.findIndex((activity) => activity.id === id);
      const from = Math.max(0, index - 15);
      return { activities: list.slice(from, index >= 0 ? from + 30 : 30) };
    }
    case "activityDetail": {
      const parsed = parseCorosActivityId(path[1]);
      if (!parsed) return null;
      const record = await resolveRecord(context, parsed, options);
      const args = { labelId: parsed.labelId, sportType: parsed.sportType };
      const summaryResult = await callTool(
        config,
        "queryActivitySummary",
        args,
        fetchOptions,
        { optional: true },
      );
      const summaryText = resultText(summaryResult);
      const summary =
        summaryText && !isCorosEmptyText(summaryText)
          ? parseCorosActivitySummary(summaryText)
          : { ...EMPTY_ACTIVITY_SUMMARY };
      try {
        const detailResult = await callTool(
          config,
          "queryActivityDetail",
          args,
          fetchOptions,
          { optional: true },
        );
        const detailText = resultText(detailResult);
        if (detailText && !isCorosEmptyText(detailText)) {
          const detail = parseCorosActivitySummary(detailText);
          if (!summary.deviceName && detail.deviceName) {
            summary.deviceName = detail.deviceName;
          }
          if (!summary.location && detail.location) summary.location = detail.location;
        }
      } catch (error) {
        if (
          error instanceof CorosMcpError &&
          (error.kind === "unauthorized" ||
            error.kind === "forbidden" ||
            error.kind === "rate_limited")
        ) {
          throw error;
        }
      }
      return { activity: toCorosActivityDetail(record, summary) };
    }
    case "activityIntervals": {
      const parsed = parseCorosActivityId(path[1]);
      if (!parsed) return null;
      const record = await resolveRecord(context, parsed, options);
      const result = await callTool(
        config,
        "queryActivityLapData",
        { labelId: parsed.labelId, sportType: parsed.sportType, lapKind: "all" },
        fetchOptions,
      );
      const text = resultText(result);
      const groups = text && !isCorosEmptyText(text) ? parseCorosLapData(text) : [];
      return { intervals: toCorosActivityIntervals(record, groups) };
    }
    case "activityStreams":
      // COROS streams need a FIT download (limited daily quota), so charts
      // stay unavailable for COROS activities for now.
      return null;
  }
  return null;
}
