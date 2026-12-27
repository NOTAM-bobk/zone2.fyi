/**
 * Fitbit-backed answers for the intervals.icu proxy routes. When a session has
 * Fitbit (through Google Health) but not intervals.icu or Garmin, the Calendar,
 * Activities, Activity detail and Fitness pages read the same allowlisted
 * shapes, built from Fitbit data.
 */
import type {
  ActivityDetail,
  ActivityInterval,
  ActivityStreams,
  ActivitySummary,
  ActivityZoneSet,
  ActivityZoneSummary,
  ActivityZoneBucket,
  AthleteCurve,
  AthleteProfile,
  CalendarEventSummary,
  CurvePoint,
  SportZoneGroup,
  WellnessDay,
} from "@/lib/intervals/types";
import type { ProxyTarget } from "@/lib/intervals/proxy-policy";
import {
  buildAthleteCurve,
  computePaceCurvePoints,
  curveLabel,
  curveSpecRange,
  daysBetweenKeys,
} from "@/lib/curves";
import { addDays, isValidDateKey, type DateKey } from "@/lib/date-keys";
import { TtlCache } from "@/lib/server-cache";
import { getSportGroup } from "@/lib/sports";
import { FitbitHealthError } from "./errors";
import {
  getFitbitExercise,
  listFitbitDistanceSamples,
  listFitbitExercises,
  listFitbitHeartRateSamples,
  listFitbitHrv,
  listFitbitRestingHeartRate,
  listFitbitSleep,
  listFitbitSteps,
  listFitbitWeight,
  type FitbitDistanceSample,
  type FitbitExercise,
  type FitbitHeartRateSample,
  type FitbitSleepSession,
} from "./server";
import { DayWindowCache, isFitbitReadCacheEnabled } from "./read-cache";

const FITBIT_ACTIVITY_ID = /^fb([A-Za-z0-9_-]{1,60})$/;
/** Daily health data is read for at most the last year of a range. */
const MAX_WELLNESS_DAYS = 366;
/** Chart streams keep at most this many evenly spaced points. */
const MAX_STREAM_POINTS = 2_000;
/** A sleep session at least this long counts as night sleep without a main flag. */
const MIN_MAIN_SLEEP_MINUTES = 180;

type Options = { signal?: AbortSignal; bypassCache?: boolean };

/**
 * The Fitness page can ask for the same days through several routes at once
 * (activities and activity zones, a training range and an all-time range).
 * These windows keep one Google Health read per day for two minutes, about
 * as long as the browser keeps its own query data.
 */
const READ_CACHE_TTL_MS = 2 * 60 * 1_000;
const exerciseWindowCache = new DayWindowCache<FitbitExercise>({
  ttlMs: READ_CACHE_TTL_MS,
  dateOf: (exercise) => dateOf(exercise.startDateLocal),
  keyOf: (exercise) => exercise.id,
  compare: (a, b) =>
    a.startTime.localeCompare(b.startTime) || a.id.localeCompare(b.id),
});
const wellnessWindowCache = new DayWindowCache<WellnessDay>({
  ttlMs: READ_CACHE_TTL_MS,
  dateOf: (day) => day.date,
  keyOf: (day) => day.date,
  compare: (a, b) => a.date.localeCompare(b.date),
});

/** One curve request reads at most this many uncached run streams. */
const MAX_CURVE_STREAMS = 8;
/** "All time" pace curves look back ten years to cover an athlete's history. */
const FITBIT_ALL_CURVE_DAYS = 3_650;
/** Runs shorter than this have no useful curve points beyond the easy end. */
const CURVE_RUN_MIN_METERS = 400;
/** Finished streams do not change, so their chart data stays cached. */
const STREAM_CACHE_TTL_MS = 12 * 60 * 60 * 1_000;
const STREAM_CACHE_MAX_ENTRIES = 100;
const activityStreamsCache = new TtlCache<ActivityStreams | null>({
  maxEntries: STREAM_CACHE_MAX_ENTRIES,
});
/** Curve points are small, so finished sessions stay cached longer. */
const CURVE_POINTS_TTL_MS = 12 * 60 * 60 * 1_000;
const CURVE_CACHE_MAX_ENTRIES = 2_000;
const curvePointsCache = new TtlCache<CurvePoint[]>({
  maxEntries: CURVE_CACHE_MAX_ENTRIES,
});
/** Empty results get a short cache so a late sync can still fill them in. */
const EMPTY_CACHE_TTL_MS = 30 * 60 * 1_000;

/** Drop cached Fitbit read windows (used by tests). */
export function clearFitbitReadCaches(): void {
  exerciseWindowCache.clear();
  wellnessWindowCache.clear();
  activityStreamsCache.clear();
  curvePointsCache.clear();
}

const cacheKeyEncoder = new TextEncoder();

/** Cache key for one Fitbit user; the access token itself is never a map key. */
async function cacheUserKey(accessToken: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    cacheKeyEncoder.encode(accessToken),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export type FitbitProxyContext = {
  accessToken: string;
  accountName?: string | null;
  loadAccountEvents?: () => Promise<CalendarEventSummary[]>;
};

function round(value: number | null, digits = 0): number | null {
  if (value === null) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function utcTodayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function dateOf(value: string | null | undefined): DateKey | null {
  const key = value ? value.slice(0, 10) : "";
  return isValidDateKey(key) ? key : null;
}

function range(target: ProxyTarget): { oldest: string; newest: string } | null {
  const oldest = target.query?.oldest;
  const newest = target.query?.newest;
  if (!oldest || !newest || !isValidDateKey(oldest) || !isValidDateKey(newest)) {
    return null;
  }
  return { oldest, newest };
}

/** Map Fitbit exercise types to the intervals.icu type names the app uses. */
export function fitbitTypeToIntervals(exerciseType: string | null): string {
  const key = (exerciseType ?? "").trim().toUpperCase();
  if (!key) return "Workout";
  if (key.includes("YOGA")) return "Yoga";
  if (key.includes("PILATES")) return "Pilates";
  if (key.includes("DANCE")) return "Dance";
  const exact: Record<string, string> = {
    RUNNING: "Run",
    INCLINE_RUN: "Run",
    TRACK_RUN: "Run",
    TREADMILL: "Run",
    ULTRA_RUN: "Run",
    STROLLER_RUN: "Run",
    SWIM_RUN: "Run",
    TRAIL_RUN: "TrailRun",
    SKYRUNNING: "TrailRun",
    BIKING: "Ride",
    OUTDOOR_BIKE: "Ride",
    ASSAULT_BIKE: "Ride",
    CYCLOCROSS: "Ride",
    BIKEPACKING: "GravelRide",
    GRAVEL_BIKING: "GravelRide",
    MOUNTAIN_BIKE: "MountainBikeRide",
    ELECTRIC_BIKE: "EBikeRide",
    STATIONARY_BIKE: "VirtualRide",
    SPINNING: "VirtualRide",
    SOULCYCLE: "VirtualRide",
    SWIMMING: "Swim",
    SWIMMING_POOL: "Swim",
    SYNCHRONIZED_SWIMMING: "Swim",
    SWIMMING_OPEN_WATER: "OpenWaterSwim",
    WALKING: "Walk",
    POWER_WALKING: "Walk",
    INCLINE_WALK: "Walk",
    TREADMILL_WALK: "Walk",
    STROLLER_WALK: "Walk",
    DOG_WALKING: "Walk",
    NORDIC_WALKING: "Walk",
    RACE_WALKING: "Walk",
    WALK_WITH_WEIGHTS: "Walk",
    HIKING: "Hike",
    WEIGHTLIFTING: "WeightTraining",
    WEIGHTS: "WeightTraining",
    FREE_WEIGHTS: "WeightTraining",
    WEIGHT_MACHINES: "WeightTraining",
    BODY_WEIGHT: "WeightTraining",
    OLYMPIC_WEIGHTLIFTING: "WeightTraining",
    CROSS_TRAINING: "WeightTraining",
    CIRCUIT_TRAINING: "WeightTraining",
    CROSSFIT: "WeightTraining",
    ROWING: "Rowing",
    ROWING_MACHINE: "Rowing",
    ROW_HOUSE: "Rowing",
    ELLIPTICAL: "Elliptical",
    STAIRCLIMBER: "StairStepper",
    SKIING: "AlpineSki",
    DOWNHILL_SKI: "AlpineSki",
    BACKCOUNTRY_SKIING: "BackcountrySki",
    CROSS_COUNTRY_SKI: "NordicSki",
    ROLLER_SKIING: "NordicSki",
    SKI_ERG: "NordicSki",
    HIIT: "HighIntensityIntervalTraining",
    TENNIS: "Tennis",
    TABLE_TENNIS: "Tennis",
    PLATFORM_TENNIS: "Tennis",
    PADEL: "Tennis",
    GOLF: "Golf",
    DISC_GOLF: "Golf",
    SOCCER: "Soccer",
    BOXING: "Boxing",
    KICKBOXING: "Boxing",
    KAYAKING: "Kayaking",
    CANOEING: "Canoeing",
    ROCK_CLIMBING: "RockClimbing",
    INDOOR_CLIMBING: "RockClimbing",
    ICE_CLIMBING: "RockClimbing",
    CLIMBING: "RockClimbing",
    SURFING: "Surfing",
    SAILING: "Sailing",
    SNOWBOARDING: "Snowboard",
    ICE_SKATING: "IceSkate",
    SKATING: "IceSkate",
  };
  if (exact[key]) return exact[key]!;
  if (key.includes("BIK") || key.includes("CYCL") || key.includes("RIDE")) {
    return "Ride";
  }
  if (key.includes("RUN")) return "Run";
  if (key.includes("SWIM") || key.includes("WATER")) return "Swim";
  if (key.includes("ROW")) return "Rowing";
  if (key.includes("WALK")) return "Walk";
  if (key.includes("HIK")) return "Hike";
  if (key.includes("ELLIPTICAL")) return "Elliptical";
  if (key.includes("STAIR")) return "StairStepper";
  if (key.includes("WEIGHT") || key.includes("STRENGTH")) {
    return "WeightTraining";
  }
  if (key.includes("HIIT")) return "HighIntensityIntervalTraining";
  if (key.includes("SKI")) return "AlpineSki";
  if (key.includes("TENNIS")) return "Tennis";
  if (key.includes("GOLF")) return "Golf";
  if (key.includes("SOCCER")) return "Soccer";
  if (key.includes("BOX")) return "Boxing";
  if (key.includes("CLIMB")) return "RockClimbing";
  return "Workout";
}

/** Readable label for an exercise type with no display name ("OUTDOOR_BIKE" → "Outdoor bike"). */
export function fallbackExerciseName(exerciseType: string | null): string {
  const raw = (exerciseType ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!raw) return "Workout";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function isIndoorExercise(exerciseType: string): boolean {
  return /TREADMILL|STATIONARY|SPINNING|SOULCYCLE|ASSAULT|ELLIPTICAL|ROWING_MACHINE|SKI_ERG|STAIRCLIMBER|INDOOR|HIIT|CIRCUIT|CROSS_TRAINING|WEIGHT|CROSSFIT/.test(
    exerciseType.toUpperCase(),
  );
}

/** Fitbit heart-rate zone durations as the app's heart-rate zone set. */
export function fitbitZoneSets(exercise: FitbitExercise): ActivityZoneSet[] {
  const { light, moderate, vigorous, peak } = exercise.zoneSeconds;
  const buckets: ActivityZoneBucket[] = [
    { zone: 1, seconds: light, lower: null, upper: null },
    { zone: 2, seconds: moderate, lower: null, upper: null },
    { zone: 3, seconds: vigorous, lower: null, upper: null },
    { zone: 4, seconds: peak, lower: null, upper: null },
  ];
  const totalSeconds = buckets.reduce((sum, bucket) => sum + bucket.seconds, 0);
  return totalSeconds > 0
    ? [{ kind: "heartRate", totalSeconds, buckets }]
    : [];
}

function fitbitActivityId(id: string | undefined): string | null {
  const match = id ? FITBIT_ACTIVITY_ID.exec(id) : null;
  return match ? match[1]! : null;
}

export function toFitbitActivitySummary(exercise: FitbitExercise): ActivitySummary {
  return {
    id: `fb${exercise.id}`,
    name: exercise.name ?? fallbackExerciseName(exercise.exerciseType),
    startDateLocal: exercise.startDateLocal,
    startDate: exercise.startTime,
    type: fitbitTypeToIntervals(exercise.exerciseType),
    distanceMeters: exercise.distanceMeters,
    movingTimeSeconds: round(exercise.activeDurationSeconds),
    elevationGainMeters: exercise.elevationGainMeters,
    averageSpeedMps: exercise.averageSpeedMps,
    averageHeartRate: exercise.averageHeartRate,
    averageWatts: null,
    trainingLoad: null,
    calories: round(exercise.caloriesKcal),
    maxHeartRate: null,
    averageCadence: round(exercise.averageCadence, 1),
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

function summariesFrom(exercises: FitbitExercise[]): ActivitySummary[] {
  return exercises
    .map(toFitbitActivitySummary)
    .sort((a, b) =>
      (a.startDateLocal ?? "").localeCompare(b.startDateLocal ?? ""),
    );
}

function toActivityDetail(exercise: FitbitExercise): ActivityDetail {
  const type = fitbitTypeToIntervals(exercise.exerciseType);
  const startMs = Date.parse(exercise.startTime);
  const endMs = Date.parse(exercise.endTime);
  return {
    id: `fb${exercise.id}`,
    name: exercise.name ?? fallbackExerciseName(exercise.exerciseType),
    description: null,
    startDateLocal: exercise.startDateLocal,
    startDate: exercise.startTime,
    type,
    subType: null,
    trainer: isIndoorExercise(exercise.exerciseType),
    commute: false,
    race: false,
    limited: false,
    deviceName: exercise.deviceName,

    distanceMeters: exercise.distanceMeters,
    movingTimeSeconds: round(exercise.activeDurationSeconds),
    elapsedTimeSeconds: round((endMs - startMs) / 1_000),
    elevationGainMeters: exercise.elevationGainMeters,
    elevationLossMeters: null,
    averageSpeedMps: exercise.averageSpeedMps,
    maxSpeedMps: null,
    averageHeartRate: exercise.averageHeartRate,
    maxHeartRate: null,
    averageCadence: round(exercise.averageCadence, 1),
    maxCadence: null,
    calories: round(exercise.caloriesKcal),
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

    averageWatts: null,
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

    stanceTimeMs: exercise.stanceTimeMs,
    verticalOscillationMm: exercise.verticalOscillationMm,
    verticalRatio: exercise.verticalRatio,
    strideLengthMeters: exercise.strideLengthMeters,
    stanceBalancePercent: null,
    legSpringStiffness: null,
    impactLoadingRate: null,

    zoneSets: fitbitZoneSets(exercise),
  };
}

function toZoneSummary(exercise: FitbitExercise): ActivityZoneSummary {
  return {
    id: `fb${exercise.id}`,
    date: dateOf(exercise.startDateLocal),
    type: fitbitTypeToIntervals(exercise.exerciseType),
    zoneSets: fitbitZoneSets(exercise),
  };
}

function toActivityIntervals(exercise: FitbitExercise): ActivityInterval[] {
  const startMs = Date.parse(exercise.startTime);
  const intervals: ActivityInterval[] = [];
  exercise.splits.forEach((split, index) => {
    const splitStart = Date.parse(split.startTime);
    const splitEnd = Date.parse(split.endTime);
    if (!Number.isFinite(splitStart) || !Number.isFinite(splitEnd)) return;
    const startSeconds = Math.max(0, (splitStart - startMs) / 1_000);
    const endSeconds = Math.max(startSeconds, (splitEnd - startMs) / 1_000);
    intervals.push({
      id: String(index + 1),
      type: "WORK",
      label: `Split ${index + 1}`,
      startIndex: null,
      endIndex: null,
      startTimeSeconds: round(startSeconds, 1),
      endTimeSeconds: round(endSeconds, 1),
      movingTimeSeconds: round(split.activeDurationSeconds),
      elapsedTimeSeconds: round(endSeconds - startSeconds),
      distanceMeters: split.distanceMeters,
      averageSpeedMps: split.averageSpeedMps,
      averageWatts: null,
      weightedAverageWatts: null,
      averageHeartRate: split.averageHeartRate,
      maxHeartRate: null,
      averageCadence: null,
    });
  });
  return intervals;
}

type StreamPoint = {
  time: number;
  distance: number | null;
  heartrate: number | null;
};

/**
 * Build downsampled activity streams from Fitbit heart-rate samples and
 * cumulative distance samples. Returns null when there is nothing to chart.
 */
export function buildFitbitStreams(
  exercise: Pick<FitbitExercise, "startTime" | "endTime">,
  heartRates: readonly FitbitHeartRateSample[],
  distances: readonly FitbitDistanceSample[],
): ActivityStreams | null {
  const startMs = Date.parse(exercise.startTime);
  const endMs = Date.parse(exercise.endTime);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }
  const elapsed = (endMs - startMs) / 1_000;

  // Distance data points are interval deltas. Keep a sorted list of running
  // totals so each heart-rate sample gets the distance covered so far.
  const cumulative: { timeMs: number; total: number }[] = [];
  let running = 0;
  for (const sample of distances) {
    if (!Number.isFinite(sample.timeMs) || !Number.isFinite(sample.meters)) continue;
    running += Math.max(0, sample.meters);
    cumulative.push({ timeMs: sample.timeMs, total: running });
  }
  cumulative.sort((a, b) => a.timeMs - b.timeMs);

  const distanceAt = (timeMs: number): number | null => {
    // First distance record marks where distance tracking starts.
    let total: number | null = null;
    for (const entry of cumulative) {
      if (entry.timeMs > timeMs) break;
      total = entry.total;
    }
    return total === null ? null : Math.round(total * 10) / 10;
  };

  const points: StreamPoint[] = [];
  const pushPoint = (timeMs: number, heartrate: number | null) => {
    const offset = (timeMs - startMs) / 1_000;
    if (offset < -1 || offset > elapsed + 1) return;
    const time = Math.max(0, Math.round(offset));
    const previous = points[points.length - 1];
    if (previous && previous.time === time) {
      if (heartrate !== null) previous.heartrate = heartrate;
      return;
    }
    points.push({ time, heartrate, distance: distanceAt(timeMs) });
  };

  const sortedHeartRates = [...heartRates].sort((a, b) => a.timeMs - b.timeMs);
  if (sortedHeartRates.length > 0) {
    for (const sample of sortedHeartRates) {
      if (!Number.isFinite(sample.timeMs) || !Number.isFinite(sample.bpm)) continue;
      pushPoint(sample.timeMs, Math.round(sample.bpm));
    }
  } else {
    for (const entry of cumulative) {
      if (entry.timeMs < startMs || entry.timeMs > endMs) continue;
      pushPoint(entry.timeMs, null);
    }
  }
  if (points.length === 0) return null;

  const originalLength = points.length;
  let sampled = points;
  if (points.length > MAX_STREAM_POINTS) {
    sampled = [];
    const lastIndex = points.length - 1;
    let previousIndex = -1;
    for (let index = 0; index < MAX_STREAM_POINTS; index += 1) {
      const at = Math.round((index * lastIndex) / (MAX_STREAM_POINTS - 1));
      if (at === previousIndex) continue;
      previousIndex = at;
      sampled.push(points[at]!);
    }
  }

  return {
    originalLength,
    time: sampled.map((point) => point.time),
    distance: sampled.map((point) => point.distance),
    watts: sampled.map(() => null),
    heartrate: sampled.map((point) => point.heartrate),
    speed: sampled.map(() => null),
    cadence: sampled.map(() => null),
    altitude: sampled.map(() => null),
    temp: sampled.map(() => null),
    latitude: sampled.map(() => null),
    longitude: sampled.map(() => null),
  };
}

function sleepSecondsByWakeDate(
  sleep: readonly FitbitSleepSession[],
): Map<DateKey, number> {
  const byDate = new Map<DateKey, FitbitSleepSession[]>();
  for (const session of sleep) {
    if (!session.wakeDate) continue;
    const list = byDate.get(session.wakeDate) ?? [];
    list.push(session);
    byDate.set(session.wakeDate, list);
  }
  const minutes = new Map<DateKey, number>();
  for (const [date, sessions] of byDate) {
    let chosen = sessions.filter((session) => session.isMainSleep);
    if (chosen.length === 0) {
      // Older records may lack the main-sleep flag. Use long sessions only, so
      // a short nap never shows up as the night's sleep.
      chosen = sessions.filter(
        (session) => session.minutesAsleep >= MIN_MAIN_SLEEP_MINUTES,
      );
    }
    if (chosen.length === 0) continue;
    const total = chosen.reduce((sum, session) => sum + session.minutesAsleep, 0);
    minutes.set(date, total);
  }
  const seconds = new Map<DateKey, number>();
  for (const [date, value] of minutes) {
    seconds.set(date, Math.round(value * 60));
  }
  return seconds;
}

type WellnessInputs = {
  resting: readonly { date: DateKey; bpm: number }[];
  hrv: readonly { date: DateKey; ms: number }[];
  sleep: readonly FitbitSleepSession[];
  steps: readonly { date: DateKey; steps: number }[];
  weight: readonly { date: DateKey; weightKg: number }[];
};

/** Merge Fitbit daily readings into the app's wellness day shape. */
export function buildFitbitWellnessDays(
  from: DateKey,
  to: DateKey,
  inputs: WellnessInputs,
): WellnessDay[] {
  if (!isValidDateKey(from) || !isValidDateKey(to) || from > to) return [];
  const resting = new Map(inputs.resting.map((item) => [item.date, item.bpm]));
  const hrv = new Map(inputs.hrv.map((item) => [item.date, item.ms]));
  const steps = new Map(inputs.steps.map((item) => [item.date, item.steps]));
  const weight = new Map(inputs.weight.map((item) => [item.date, item.weightKg]));
  const sleep = sleepSecondsByWakeDate(inputs.sleep);
  const days: WellnessDay[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const restingHeartRate = resting.get(day) ?? null;
    const hrvMs = hrv.get(day) ?? null;
    const sleepSeconds = sleep.get(day) ?? null;
    const stepCount = steps.get(day) ?? null;
    const weightKg = weight.get(day) ?? null;
    if (
      restingHeartRate === null &&
      hrvMs === null &&
      sleepSeconds === null &&
      stepCount === null &&
      weightKg === null
    ) {
      continue;
    }
    days.push({
      date: day,
      restingHeartRate,
      hrv: hrvMs,
      sleepSeconds,
      sleepScore: null,
      steps: stepCount,
      weightKg,
      ctl: null,
      atl: null,
      rampRate: null,
      readiness: null,
    });
  }
  return days;
}

async function emptyWhenMissing<T>(promise: Promise<T[]>): Promise<T[]> {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof FitbitHealthError && error.kind === "not_found") {
      return [];
    }
    throw error;
  }
}

/** Read every health metric for one day window and merge it into days. */
async function loadWellnessDays(
  accessToken: string,
  from: DateKey,
  to: DateKey,
  options: Options = {},
): Promise<WellnessDay[]> {
  const rangeInput = { from, to };
  const fetchOptions = { signal: options.signal };
  const [resting, hrv, sleep, steps, weight] = await Promise.all([
    emptyWhenMissing(
      listFitbitRestingHeartRate(accessToken, rangeInput, fetchOptions),
    ),
    emptyWhenMissing(listFitbitHrv(accessToken, rangeInput, fetchOptions)),
    emptyWhenMissing(listFitbitSleep(accessToken, rangeInput, fetchOptions)),
    emptyWhenMissing(listFitbitSteps(accessToken, rangeInput, fetchOptions)),
    emptyWhenMissing(listFitbitWeight(accessToken, rangeInput, fetchOptions)),
  ]);
  return buildFitbitWellnessDays(from, to, {
    resting,
    hrv,
    sleep,
    steps,
    weight,
  });
}

async function wellnessRange(
  accessToken: string,
  oldest: string,
  newest: string,
  options: Options,
): Promise<WellnessDay[]> {
  const today = utcTodayKey();
  const end = newest > today ? today : newest;
  const earliest = addDays(end, -(MAX_WELLNESS_DAYS - 1));
  const start = oldest < earliest ? earliest : oldest;
  if (start > end) return [];
  if (!isFitbitReadCacheEnabled()) {
    return loadWellnessDays(accessToken, start, end, options);
  }
  // Shared reads must not depend on one caller's abort signal, so the cached
  // path lets the per-request timeout guard every Google Health call.
  return wellnessWindowCache.load(
    await cacheUserKey(accessToken),
    start,
    end,
    (range) => loadWellnessDays(accessToken, range.from, range.to),
    { bypass: options.bypassCache },
  );
}

/** Exercise sessions in [from, to], shared across overlapping reads. */
async function exercisesInRange(
  accessToken: string,
  from: string,
  to: string,
  options: Options,
): Promise<FitbitExercise[]> {
  if (!isFitbitReadCacheEnabled()) {
    return listFitbitExercises(
      accessToken,
      { from, to },
      { signal: options.signal },
    );
  }
  return exerciseWindowCache.load(
    await cacheUserKey(accessToken),
    from,
    to,
    (range) => listFitbitExercises(accessToken, range),
    { bypass: options.bypassCache },
  );
}

function athleteProfile(context: FitbitProxyContext): AthleteProfile {
  const name = context.accountName?.trim() || "Fitbit athlete";
  const [firstName, ...rest] = name.split(/\s+/);
  return {
    id: "fitbit",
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

async function loadActivityStreams(
  accessToken: string,
  exercise: FitbitExercise,
  options: Options,
): Promise<ActivityStreams | null> {
  const startMs = Date.parse(exercise.startTime);
  const endMs = Date.parse(exercise.endTime);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }
  const fromIso = new Date(startMs).toISOString();
  const toIso = new Date(endMs + 1_000).toISOString();
  const [heartRates, distances] = await Promise.all([
    emptyWhenMissing(
      listFitbitHeartRateSamples(accessToken, fromIso, toIso, options),
    ),
    emptyWhenMissing(
      listFitbitDistanceSamples(accessToken, fromIso, toIso, options),
    ),
  ]);
  return buildFitbitStreams(exercise, heartRates, distances);
}

/** Cache key for one exercise's chart streams; never holds the raw token. */
function exerciseCacheKey(userKey: string, exercise: FitbitExercise): string {
  return `${userKey}\0${exercise.id}\0${exercise.startTime}\0${exercise.endTime}`;
}

/** Cache key for one exercise's pace curve points. */
function curvePointsKey(userKey: string, exercise: FitbitExercise): string {
  return `${userKey}\0pace\0${exercise.id}\0${exercise.startTime}\0${exercise.endTime}`;
}

/**
 * Chart streams for one exercise. The same heart-rate and distance read feeds
 * the activity chart and Fitbit pace curves, so cached streams are shared
 * between the Fitness and Tools pages.
 */
async function activityStreams(
  accessToken: string,
  exercise: FitbitExercise,
  options: Options,
): Promise<ActivityStreams | null> {
  if (!isFitbitReadCacheEnabled()) {
    return loadActivityStreams(accessToken, exercise, options);
  }
  const userKey = await cacheUserKey(accessToken);
  const key = exerciseCacheKey(userKey, exercise);
  // Shared reads drop the caller's abort signal; each Google Health call
  // still has its own timeout.
  const streams = await activityStreamsCache.getOrLoad(
    key,
    STREAM_CACHE_TTL_MS,
    () => loadActivityStreams(accessToken, exercise, {}),
    { bypass: options.bypassCache },
  );
  if (streams === null) {
    activityStreamsCache.set(key, null, EMPTY_CACHE_TTL_MS);
  }
  return streams;
}

function eventsInRange(
  events: CalendarEventSummary[],
  oldest: string,
  newest: string,
): CalendarEventSummary[] {
  return events
    .filter((event) => {
      const date = dateOf(event.startDateLocal);
      return date !== null && date >= oldest && date <= newest;
    })
    .sort((a, b) => (a.startDateLocal ?? "").localeCompare(b.startDateLocal ?? ""));
}

type FitbitCurveWindow = {
  spec: string;
  oldest: string;
  newest: string;
  allTime: boolean;
};

function curveNewestFirst(a: FitbitExercise, b: FitbitExercise): number {
  return (
    (b.startDateLocal ?? "").localeCompare(a.startDateLocal ?? "") ||
    b.id.localeCompare(a.id)
  );
}

/** Likely effort quality: average speed for runs. */
function curveStrength(exercise: FitbitExercise): number {
  return exercise.averageSpeedMps ?? 0;
}

/** Longest sessions cover the long end of the curve. */
function curveLength(exercise: FitbitExercise): number {
  return exercise.distanceMeters ?? 0;
}

/**
 * Newest first, then midpoints of the remaining dates, so a few reads are
 * spread across the whole period instead of only its newest end.
 */
function spreadAcrossDates(
  newestFirstExercises: readonly FitbitExercise[],
): FitbitExercise[] {
  if (newestFirstExercises.length === 0) return [];
  const spread: FitbitExercise[] = [newestFirstExercises[0]!];
  const ranges: [number, number][] = [[1, newestFirstExercises.length - 1]];
  for (let head = 0; head < ranges.length; head += 1) {
    const [start, end] = ranges[head]!;
    if (start > end) continue;
    const middle = Math.floor((start + end) / 2);
    spread.push(newestFirstExercises[middle]!);
    ranges.push([start, middle - 1], [middle + 1, end]);
  }
  return spread;
}

/**
 * Order runs so the next batch is likely to hold best efforts and still
 * covers the whole period: interleave top average speed, longest sessions,
 * and sessions spread across the dates.
 */
function orderCurveCandidates(
  candidates: readonly FitbitExercise[],
): FitbitExercise[] {
  const byStrength = [...candidates].sort(
    (a, b) => curveStrength(b) - curveStrength(a) || curveNewestFirst(a, b),
  );
  const byLength = [...candidates].sort(
    (a, b) => curveLength(b) - curveLength(a) || curveNewestFirst(a, b),
  );
  const byDate = spreadAcrossDates([...candidates].sort(curveNewestFirst));
  const lanes = [byStrength, byLength, byDate];
  const seen = new Set<string>();
  const ordered: FitbitExercise[] = [];
  for (let round = 0; round < candidates.length; round += 1) {
    for (const lane of lanes) {
      const exercise = lane[round];
      if (!exercise || seen.has(exercise.id)) continue;
      seen.add(exercise.id);
      ordered.push(exercise);
    }
  }
  return ordered;
}

/**
 * Build pace curves for one or two periods from Fitbit heart-rate and
 * distance streams. Every qualifying run in a period is a candidate. Each
 * request reads the next batch of uncached streams, chosen from likely best
 * efforts across the whole period, and caches each run's streams and points.
 * The curve merges every cached run, so later requests widen coverage without
 * reading the same streams again.
 */
async function fitbitPaceCurves(
  accessToken: string,
  specs: readonly string[],
  options: Options,
): Promise<AthleteCurve[]> {
  if (specs.length === 0 || specs.length > 2) return [];
  const today = utcTodayKey();
  const windows: FitbitCurveWindow[] = [];
  for (const spec of specs) {
    if (spec === "all") {
      windows.push({
        spec,
        oldest: addDays(today, -(FITBIT_ALL_CURVE_DAYS - 1)),
        newest: today,
        allTime: true,
      });
      continue;
    }
    const range = curveSpecRange(spec);
    if (!range) return [];
    windows.push({
      spec,
      oldest: range.oldest,
      newest: range.newest,
      allTime: false,
    });
  }
  const overallOldest = windows.reduce(
    (min, window) => (window.oldest < min ? window.oldest : min),
    windows[0]!.oldest,
  );
  const overallNewest = windows.reduce(
    (max, window) => (window.newest > max ? window.newest : max),
    windows[0]!.newest,
  );
  const exercises = await exercisesInRange(
    accessToken,
    overallOldest,
    overallNewest,
    options,
  );
  const perWindow = windows.map((window) => ({
    window,
    candidates: exercises.filter((exercise) => {
      const date = dateOf(exercise.startDateLocal);
      if (!date || date < window.oldest || date > window.newest) return false;
      if (getSportGroup(fitbitTypeToIntervals(exercise.exerciseType)) !== "run") {
        return false;
      }
      return (exercise.distanceMeters ?? 0) >= CURVE_RUN_MIN_METERS;
    }),
  }));

  // Cached sessions count toward every window they fall in. An empty cached
  // value marks a run already tried that has no usable distance data.
  const userKey = isFitbitReadCacheEnabled()
    ? await cacheUserKey(accessToken)
    : null;
  const computed = new Map<string, CurvePoint[]>();
  const known = new Set<string>();
  if (userKey && !options.bypassCache) {
    for (const { candidates } of perWindow) {
      for (const exercise of candidates) {
        if (known.has(exercise.id)) continue;
        const points = curvePointsCache.get(curvePointsKey(userKey, exercise));
        if (points === undefined) continue;
        known.add(exercise.id);
        if (points.length > 0) computed.set(exercise.id, points);
      }
    }
  }

  const perWindowBudget = Math.max(
    1,
    Math.floor(MAX_CURVE_STREAMS / windows.length),
  );
  const planned = new Set<string>();
  const toFetch: FitbitExercise[] = [];
  for (const { candidates } of perWindow) {
    const uncached = candidates.filter(
      (exercise) => !known.has(exercise.id) && !planned.has(exercise.id),
    );
    let budget = perWindowBudget;
    for (const exercise of orderCurveCandidates(uncached)) {
      if (budget <= 0) break;
      planned.add(exercise.id);
      toFetch.push(exercise);
      budget -= 1;
    }
  }

  for (const exercise of toFetch) {
    if (options.signal?.aborted) break;
    let streams: ActivityStreams | null;
    try {
      streams = await activityStreams(accessToken, exercise, options);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (
        error instanceof FitbitHealthError &&
        (error.kind === "unauthorized" ||
          error.kind === "forbidden" ||
          error.kind === "account_not_linked" ||
          error.kind === "rate_limited" ||
          error.kind === "api_disabled")
      ) {
        throw error;
      }
      // One broken stream must not hide the rest of the curve.
      continue;
    }
    const points = streams
      ? computePaceCurvePoints(
          streams.time,
          streams.distance,
          streams.speed,
          exercise.id,
        )
      : [];
    if (userKey) {
      curvePointsCache.set(
        curvePointsKey(userKey, exercise),
        points,
        points.length > 0 ? CURVE_POINTS_TTL_MS : EMPTY_CACHE_TTL_MS,
      );
    }
    if (points.length > 0) computed.set(exercise.id, points);
  }

  const curves: AthleteCurve[] = [];
  for (const { window, candidates } of perWindow) {
    const used = candidates.filter(
      (exercise) => (computed.get(exercise.id)?.length ?? 0) > 0,
    );
    if (used.length === 0) continue;
    const range = curveSpecRange(window.spec);
    const dates = used
      .map((exercise) => dateOf(exercise.startDateLocal))
      .filter((date): date is DateKey => date !== null)
      .sort();
    let startDateLocal = range?.oldest ?? dates[0] ?? window.oldest;
    let endDateLocal = range?.newest ?? dates[dates.length - 1] ?? window.newest;
    let days: number | null = range?.days ?? FITBIT_ALL_CURVE_DAYS;
    if (window.allTime && dates.length > 0) {
      startDateLocal = dates[0]!;
      endDateLocal = dates[dates.length - 1]!;
      days = daysBetweenKeys(startDateLocal, endDateLocal) ?? days;
    }
    const curve = buildAthleteCurve(
      window.spec,
      "pace",
      used.map((exercise) => ({
        activityId: `fb${exercise.id}`,
        points: computed.get(exercise.id)!,
      })),
      {
        label: window.spec === "all" ? "All time" : curveLabel(window.spec),
        startDateLocal,
        endDateLocal,
        days,
        movingTimeSeconds: Math.round(
          used.reduce(
            (sum, exercise) => sum + (exercise.activeDurationSeconds ?? 0),
            0,
          ),
        ),
      },
    );
    if (curve) curves.push(curve);
  }
  return curves;
}

/**
 * Build the browser payload for one proxy GET from Fitbit. Returns null when
 * the route has no Fitbit equivalent or the item does not exist.
 */
export async function buildFitbitProxyPayload(
  target: ProxyTarget,
  path: readonly string[],
  context: FitbitProxyContext,
  options: Options = {},
): Promise<Record<string, unknown> | null> {
  const { accessToken } = context;
  switch (target.resource) {
    case "athlete":
      return { athlete: athleteProfile(context) };
    case "activities": {
      const r = range(target);
      if (!r) return null;
      const exercises = await exercisesInRange(
        accessToken,
        r.oldest,
        r.newest,
        options,
      );
      const activities = summariesFrom(exercises).filter((activity) => {
        const date = dateOf(activity.startDateLocal);
        return date !== null && date >= r.oldest && date <= r.newest;
      });
      return { activities };
    }
    case "activityZones": {
      const r = range(target);
      if (!r) return null;
      const exercises = await exercisesInRange(
        accessToken,
        r.oldest,
        r.newest,
        options,
      );
      const activities = exercises
        .filter((exercise) => {
          const date = dateOf(exercise.startDateLocal);
          return date !== null && date >= r.oldest && date <= r.newest;
        })
        .map(toZoneSummary);
      return { activities };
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
      const [day] = await wellnessRange(accessToken, date, date, options);
      return { wellness: day ?? null };
    }
    case "wellnessRange": {
      const r = range(target);
      if (!r) return null;
      return { wellness: await wellnessRange(accessToken, r.oldest, r.newest, options) };
    }
    case "sportSettings": {
      const sportSettings: SportZoneGroup[] = [];
      return { sportSettings };
    }
    case "athleteCurves": {
      const kind = target.curveKind;
      const specs = (target.query?.curves ?? "").split(",").filter(Boolean);
      // Google Health has no power stream, so only pace curves are built.
      if (kind !== "pace" || specs.length === 0) return { curves: [] };
      return { curves: await fitbitPaceCurves(accessToken, specs, options) };
    }
    case "activitiesAround": {
      const id = fitbitActivityId(target.query?.activity_id);
      if (!id) return null;
      const exercise = await getFitbitExercise(accessToken, id, options);
      const date = dateOf(exercise.startDateLocal);
      if (!date) return null;
      const list = summariesFrom(
        await exercisesInRange(
          accessToken,
          addDays(date, -60),
          addDays(date, 60),
          options,
        ),
      );
      const index = list.findIndex((activity) => activity.id === `fb${id}`);
      const from = Math.max(0, index - 15);
      return { activities: list.slice(from, from + 30) };
    }
    case "activityDetail": {
      const id = fitbitActivityId(path[1]);
      if (!id) return null;
      const exercise = await getFitbitExercise(accessToken, id, options);
      return { activity: toActivityDetail(exercise) };
    }
    case "activityIntervals": {
      const id = fitbitActivityId(path[1]);
      if (!id) return null;
      const exercise = await getFitbitExercise(accessToken, id, options);
      return { intervals: toActivityIntervals(exercise) };
    }
    case "activityStreams": {
      const id = fitbitActivityId(path[1]);
      if (!id) return null;
      const exercise = await getFitbitExercise(accessToken, id, options);
      const streams = await activityStreams(accessToken, exercise, options);
      return streams ? { streams } : null;
    }
  }
  return null;
}
