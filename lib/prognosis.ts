/**
 * Effective VO2max, marathon shape, and race prognosis calculations.
 *
 * The formulas follow the published RUNALYZE calculations (Daniels–Gilbert
 * oxygen cost, heart-rate based VO2max estimate, marathon shape, and the
 * VO2max prognosis adjustment) so our numbers mean the same thing runners
 * already know from Runalyze:
 * - Runalyze OSS `VO2maxCalculator::getExpectedPercentageOfVO2maxAt`
 * - Runalyze OSS `DanielsGilbertFormula`
 * - Runalyze OSS `MarathonShape` and `BasicEndurance`
 * - Runalyze OSS `Prognosis/VO2max`, `Cameron`, `Steffny`
 */
import { getActivityDateKey } from "@/lib/calendar";
import {
  addDays,
  diffDays,
  isValidDateKey,
  type DateKey,
} from "@/lib/date-keys";
import type { ActivitySummary } from "@/lib/intervals/types";
import { getSportGroup } from "@/lib/sports";

export const DEFAULT_MAX_HEART_RATE = 185;
export const DEFAULT_CORRECTION_FACTOR = 1;
export const CORRECTION_FACTOR_MIN = 0.8;
export const CORRECTION_FACTOR_MAX = 1.2;

/** Runs shorter or longer than this are left out of the VO2max shape. */
export const VO2MAX_MIN_RUN_SECONDS = 10 * 60;
export const VO2MAX_MAX_RUN_SECONDS = 4 * 60 * 60;
export const VO2MAX_MIN_DISTANCE_METERS = 1_000;
export const VO2MAX_HR_MIN_FRACTION = 0.55;
export const VO2MAX_HR_MAX_FRACTION = 1.03;
export const VO2MAX_MIN = 20;
export const VO2MAX_MAX = 85;

/** VO2max shape averages this many days, like Runalyze. */
export const VO2MAX_SHAPE_WINDOW_DAYS = 30;

/* -------------------------------------------------------------------------- */
/* Daniels–Gilbert oxygen cost                                                */
/* -------------------------------------------------------------------------- */

/** Oxygen cost (ml/kg/min) of running at a velocity in metres per minute. */
export function oxygenCostAtVelocity(metersPerMinute: number): number {
  if (!Number.isFinite(metersPerMinute) || metersPerMinute <= 0) return 0;
  return Math.max(
    0,
    -4.6 + 0.182253 * metersPerMinute + 0.000104 * metersPerMinute ** 2,
  );
}

/** Velocity (metres per minute) whose oxygen cost equals the given VO2. */
export function velocityAtOxygenCost(vo2: number): number {
  if (!Number.isFinite(vo2) || vo2 <= 0) return 0;
  const velocity = -876 + Math.sqrt(876 * 876 + (4.6 + vo2) / 0.000104);
  return Number.isFinite(velocity) && velocity > 0 ? velocity : 0;
}

/** Share of VO2max that can be held for a race lasting this many minutes. */
export function sustainableVo2Fraction(minutes: number): number {
  return (
    0.8 +
    0.1894393 * Math.exp(-0.012778 * minutes) +
    0.2989558 * Math.exp(-0.1932605 * minutes)
  );
}

/**
 * Race-equivalent effective VO2max (often called VDOT) for a distance and
 * time. A 10 km in 40:00 gives about 52, matching the Runalyze table.
 */
export function raceEquivalentVo2max(
  distanceMeters: number,
  timeSeconds: number,
): number | null {
  if (
    !Number.isFinite(distanceMeters) ||
    !Number.isFinite(timeSeconds) ||
    distanceMeters <= 0 ||
    timeSeconds <= 0
  ) {
    return null;
  }
  const minutes = timeSeconds / 60;
  const velocity = distanceMeters / minutes;
  if (velocity < 50 || velocity > 1_000) return null;
  const fraction = sustainableVo2Fraction(minutes);
  if (!(fraction > 0)) return null;
  const vo2 = oxygenCostAtVelocity(velocity) / fraction;
  return Number.isFinite(vo2) ? vo2 : null;
}

/* -------------------------------------------------------------------------- */
/* Effective VO2max from heart rate and pace                                  */
/* -------------------------------------------------------------------------- */

/** Expected share of VO2max at a heart-rate fraction of max HR. */
export function heartRateFractionToVo2Fraction(hrFraction: number): number {
  if (!Number.isFinite(hrFraction) || hrFraction <= 0) return 0;
  return Math.exp((hrFraction - 1.00466) / 0.68725);
}

export type Vo2maxEstimateInput = {
  distanceMeters: number;
  durationSeconds: number;
  averageSpeedMps?: number | null;
  averageHeartRate: number | null | undefined;
};

export type Vo2maxOptions = {
  maxHeartRate?: number;
  /** Multiplier for individual heart-rate response. Typical range 0.85–0.95. */
  correctionFactor?: number;
};

function cleanMaxHeartRate(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 100 && value <= 250
    ? value
    : DEFAULT_MAX_HEART_RATE;
}

function cleanCorrection(value: number | undefined): number {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= CORRECTION_FACTOR_MIN &&
    value <= CORRECTION_FACTOR_MAX
    ? value
    : DEFAULT_CORRECTION_FACTOR;
}

/**
 * Estimate effective VO2max for one run from its pace and average heart rate.
 * Returns null when the run is too short, too long, or lacks usable HR/pace.
 */
export function estimateEffectiveVo2max(
  run: Vo2maxEstimateInput,
  options: Vo2maxOptions = {},
): number | null {
  const { distanceMeters, durationSeconds, averageHeartRate } = run;
  if (
    !Number.isFinite(distanceMeters) ||
    !Number.isFinite(durationSeconds) ||
    typeof averageHeartRate !== "number" ||
    !Number.isFinite(averageHeartRate)
  ) {
    return null;
  }
  if (distanceMeters < VO2MAX_MIN_DISTANCE_METERS) return null;
  if (
    durationSeconds < VO2MAX_MIN_RUN_SECONDS ||
    durationSeconds > VO2MAX_MAX_RUN_SECONDS
  ) {
    return null;
  }
  let speed = run.averageSpeedMps;
  if (typeof speed !== "number" || !Number.isFinite(speed) || speed <= 0) {
    speed = distanceMeters / durationSeconds;
  }
  const speedMetersPerMinute = speed * 60;
  if (speedMetersPerMinute < 80 || speedMetersPerMinute > 450) return null;

  const maxHeartRate = cleanMaxHeartRate(options.maxHeartRate);
  const hrFraction = averageHeartRate / maxHeartRate;
  if (hrFraction < VO2MAX_HR_MIN_FRACTION || hrFraction > VO2MAX_HR_MAX_FRACTION) {
    return null;
  }
  const fraction = heartRateFractionToVo2Fraction(hrFraction);
  if (fraction < 0.3 || fraction > 1.1) return null;

  const speedAtMax = speedMetersPerMinute / fraction;
  const raw = oxygenCostAtVelocity(speedAtMax);
  const vo2max = raw * cleanCorrection(options.correctionFactor);
  if (!Number.isFinite(vo2max) || vo2max < VO2MAX_MIN || vo2max > VO2MAX_MAX) {
    return null;
  }
  return vo2max;
}

export type Vo2maxEstimate = {
  activityId: string;
  name: string;
  date: DateKey;
  distanceMeters: number;
  durationSeconds: number;
  averageHeartRate: number;
  heartRateFraction: number;
  averageSpeedMps: number;
  paceSecondsPerKm: number;
  vo2max: number;
};

export function buildVo2maxEstimates(
  activities: readonly ActivitySummary[],
  options: Vo2maxOptions = {},
): Vo2maxEstimate[] {
  const maxHeartRate = cleanMaxHeartRate(options.maxHeartRate);
  const estimates: Vo2maxEstimate[] = [];
  for (const activity of activities) {
    if (activity.limited) continue;
    if (getSportGroup(activity.type) !== "run") continue;
    const date = getActivityDateKey(activity);
    const distance = activity.distanceMeters;
    const duration = activity.movingTimeSeconds;
    const heartRate = activity.averageHeartRate;
    if (!date || !isValidDateKey(date)) continue;
    if (distance === null || duration === null || heartRate === null) continue;
    const vo2max = estimateEffectiveVo2max(
      {
        distanceMeters: distance,
        durationSeconds: duration,
        averageSpeedMps: activity.averageSpeedMps,
        averageHeartRate: heartRate,
      },
      { maxHeartRate, correctionFactor: options.correctionFactor },
    );
    if (vo2max === null) continue;
    const speed =
      activity.averageSpeedMps !== null && activity.averageSpeedMps > 0
        ? activity.averageSpeedMps
        : distance / duration;
    estimates.push({
      activityId: activity.id,
      name: activity.name,
      date,
      distanceMeters: distance,
      durationSeconds: duration,
      averageHeartRate: heartRate,
      heartRateFraction: heartRate / maxHeartRate,
      averageSpeedMps: speed,
      paceSecondsPerKm: 1_000 / speed,
      vo2max,
    });
  }
  return estimates.sort(
    (a, b) =>
      a.date.localeCompare(b.date) || a.activityId.localeCompare(b.activityId),
  );
}

/* -------------------------------------------------------------------------- */
/* VO2max shape                                                               */
/* -------------------------------------------------------------------------- */

export type Vo2maxShapePoint = {
  date: DateKey;
  /** Average estimate on this day. */
  value: number;
  /** Rolling 30-day average up to and including this day. */
  trend: number;
  count: number;
};

export type Vo2maxShape = {
  estimates: Vo2maxEstimate[];
  points: Vo2maxShapePoint[];
  /** Average of estimates in the last 30 days. Null when there are none. */
  current: number | null;
  /** Average of estimates 30–59 days before today. */
  previous: number | null;
  change: number | null;
  best: number | null;
  last30Count: number;
};

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

/**
 * Build per-day estimates and the rolling 30-day shape. Days without a run
 * count as zero-weight, exactly like Runalyze's "average of the last 30 days"
 * over the runs recorded in that window.
 */
export function buildVo2maxShape(
  activities: readonly ActivitySummary[],
  options: Vo2maxOptions & { today: DateKey },
): Vo2maxShape {
  const { today } = options;
  const estimates = buildVo2maxEstimates(activities, options).filter(
    (estimate) => estimate.date <= today,
  );

  const byDay = new Map<DateKey, number[]>();
  for (const estimate of estimates) {
    const list = byDay.get(estimate.date);
    if (list) list.push(estimate.vo2max);
    else byDay.set(estimate.date, [estimate.vo2max]);
  }

  const points: Vo2maxShapePoint[] = [];
  const dates = [...byDay.keys()].sort();
  let windowStart = 0;
  for (let index = 0; index < dates.length; index += 1) {
    const date = dates[index]!;
    const startDate = addDays(date, -(VO2MAX_SHAPE_WINDOW_DAYS - 1));
    while (
      windowStart < index &&
      (dates[windowStart] ?? "") < startDate
    ) {
      windowStart += 1;
    }
    const windowValues: number[] = [];
    for (let cursor = windowStart; cursor <= index; cursor += 1) {
      const values = byDay.get(dates[cursor]!) ?? [];
      for (const value of values) windowValues.push(value);
    }
    const dayValues = byDay.get(date) ?? [];
    const trend = mean(windowValues);
    const value = mean(dayValues);
    if (trend === null || value === null) continue;
    points.push({ date, value, trend, count: windowValues.length });
  }

  const currentStart = addDays(today, -(VO2MAX_SHAPE_WINDOW_DAYS - 1));
  const previousEnd = addDays(currentStart, -1);
  const previousStart = addDays(previousEnd, -(VO2MAX_SHAPE_WINDOW_DAYS - 1));

  const currentValues: number[] = [];
  const previousValues: number[] = [];
  for (const estimate of estimates) {
    if (estimate.date >= currentStart) currentValues.push(estimate.vo2max);
    else if (estimate.date >= previousStart && estimate.date <= previousEnd) {
      previousValues.push(estimate.vo2max);
    }
  }

  const current = mean(currentValues);
  const previous = mean(previousValues);
  const best = estimates.reduce<number | null>(
    (top, estimate) => (top === null || estimate.vo2max > top ? estimate.vo2max : top),
    null,
  );

  return {
    estimates,
    points,
    current,
    previous,
    change: current !== null && previous !== null ? current - previous : null,
    best,
    last30Count: currentValues.length,
  };
}

/* -------------------------------------------------------------------------- */
/* Marathon shape                                                             */
/* -------------------------------------------------------------------------- */

export const MARATHON_SHAPE_MIN_VO2MAX = 25;
export const MARATHON_SHAPE_MIN_LONG_RUN_KM = 13;
export const MARATHON_SHAPE_LONG_RUN_WINDOW_DAYS = 70;
export const MARATHON_SHAPE_WEEKLY_WINDOW_DAYS = 182;
export const MARATHON_SHAPE_MIN_WEEKLY_WINDOW_DAYS = 70;
export const MARATHON_SHAPE_WEEKLY_WEIGHT = 0.67;
export const MARATHON_SHAPE_LONG_RUN_WEIGHT = 0.33;

export type MarathonShape = {
  /** 0–100+; 100 matches a full marathon build for this VO2max. */
  percent: number;
  /** Average weekly running distance inside the window. */
  weeklyAvgKm: number;
  weeklyTargetKm: number;
  /** 0–1+ share of the weekly distance target met. */
  weeklyScore: number;
  /** 0–1+ share of the long-run target met. */
  longRunScore: number;
  longRunTargetKm: number;
  longRunPoints: number;
  weeklyWindowDays: number;
  longRunWindowDays: number;
  runsInWindow: number;
};

export function marathonShapeWeeklyTarget(vo2max: number): number {
  const base = Math.max(
    Number.isFinite(vo2max) ? vo2max : MARATHON_SHAPE_MIN_VO2MAX,
    MARATHON_SHAPE_MIN_VO2MAX,
  );
  return base ** 1.135;
}

export function marathonShapeLongRunTarget(vo2max: number): number {
  const base = Math.max(
    Number.isFinite(vo2max) ? vo2max : MARATHON_SHAPE_MIN_VO2MAX,
    MARATHON_SHAPE_MIN_VO2MAX,
  );
  return Math.log(base / 4) * 12;
}

/**
 * Marathon shape from running volume and long runs, following Runalyze:
 * 67% weekly distance target, 33% long-run target, weighted by run age.
 */
export function computeMarathonShape(
  activities: readonly ActivitySummary[],
  vo2max: number,
  today: DateKey,
): MarathonShape {
  const weeklyTargetKm = marathonShapeWeeklyTarget(vo2max);
  const longRunTargetKm = marathonShapeLongRunTarget(vo2max);
  const longRunSpan = Math.max(1, longRunTargetKm - MARATHON_SHAPE_MIN_LONG_RUN_KM);

  const runs: { date: DateKey; km: number }[] = [];
  for (const activity of activities) {
    if (activity.limited) continue;
    if (getSportGroup(activity.type) !== "run") continue;
    const date = getActivityDateKey(activity);
    if (!date || !isValidDateKey(date) || date > today) continue;
    const distance = activity.distanceMeters;
    if (distance === null || !(distance > 0)) continue;
    runs.push({ date, km: distance / 1_000 });
  }

  let firstDate: DateKey | null = null;
  for (const run of runs) {
    if (firstDate === null || run.date < firstDate) firstDate = run.date;
  }
  const daysSinceFirst = firstDate ? Math.max(1, diffDays(today, firstDate) + 1) : 0;
  const weeklyWindowDays = Math.min(
    MARATHON_SHAPE_WEEKLY_WINDOW_DAYS,
    Math.max(MARATHON_SHAPE_MIN_WEEKLY_WINDOW_DAYS, daysSinceFirst),
  );
  const weeklyStart = addDays(today, -(weeklyWindowDays - 1));
  const longStart = addDays(today, -(MARATHON_SHAPE_LONG_RUN_WINDOW_DAYS - 1));

  let kmInWindow = 0;
  let runsInWindow = 0;
  let longRunPoints = 0;
  for (const run of runs) {
    if (run.date >= weeklyStart) {
      kmInWindow += run.km;
      runsInWindow += 1;
    }
    if (run.date >= longStart && run.km > MARATHON_SHAPE_MIN_LONG_RUN_KM) {
      const ageDays = diffDays(today, run.date);
      const weight = Math.max(
        0,
        2 - (2 / MARATHON_SHAPE_LONG_RUN_WINDOW_DAYS) * ageDays,
      );
      const ratio = (run.km - MARATHON_SHAPE_MIN_LONG_RUN_KM) / longRunSpan;
      longRunPoints += weight * ratio * ratio;
    }
  }

  const weeklyAvgKm = kmInWindow / (weeklyWindowDays / 7);
  const weeklyScore = weeklyAvgKm / weeklyTargetKm;
  const longRunScore =
    (longRunPoints * 7) / MARATHON_SHAPE_LONG_RUN_WINDOW_DAYS;
  const percent = Math.round(
    100 *
      (weeklyScore * MARATHON_SHAPE_WEEKLY_WEIGHT +
        longRunScore * MARATHON_SHAPE_LONG_RUN_WEIGHT),
  );

  return {
    percent,
    weeklyAvgKm,
    weeklyTargetKm,
    weeklyScore,
    longRunScore,
    longRunTargetKm,
    longRunPoints,
    weeklyWindowDays,
    longRunWindowDays: MARATHON_SHAPE_LONG_RUN_WINDOW_DAYS,
    runsInWindow,
  };
}

/* -------------------------------------------------------------------------- */
/* Race prognosis                                                             */
/* -------------------------------------------------------------------------- */

export const PROGNOSIS_DISTANCE_OPTIONS = [
  { id: "3k", label: "3 km", km: 3 },
  { id: "5k", label: "5K", km: 5 },
  { id: "10k", label: "10K", km: 10 },
  { id: "10mi", label: "10 miles", km: 16.09344 },
  { id: "half", label: "Half marathon", km: 21.0975 },
  { id: "marathon", label: "Marathon", km: 42.195 },
  { id: "50k", label: "50 km", km: 50 },
] as const;

export type PrognosisDistanceId = (typeof PROGNOSIS_DISTANCE_OPTIONS)[number]["id"];

/**
 * Shape adjustment for a race distance, from Runalyze: longer races need more
 * marathon shape. A fully prepared athlete keeps 100% of the VO2max; a race
 * far beyond the current shape keeps at least 60%.
 */
export function shapeAdjustmentForDistance(
  distanceKm: number,
  shapePercent: number,
): number {
  const requiredShape = Math.pow(Math.max(0, distanceKm), 1.23);
  const shapeFactor = Math.max(0, 1 - (requiredShape - shapePercent) / 100);
  return Math.min(1, 0.6 + 0.4 * shapeFactor);
}

/** Race time (seconds) for a given effective VO2max, via Daniels–Gilbert. */
export function vo2maxRaceTime(
  vo2max: number,
  distanceKm: number,
): number | null {
  if (
    !Number.isFinite(vo2max) ||
    vo2max < 15 ||
    vo2max > 90 ||
    !Number.isFinite(distanceKm) ||
    distanceKm <= 0
  ) {
    return null;
  }
  const distanceMeters = distanceKm * 1_000;
  let low = 2 * 60 * distanceKm;
  let high = 10 * 60 * distanceKm;
  const atLow = raceEquivalentVo2max(distanceMeters, low);
  const atHigh = raceEquivalentVo2max(distanceMeters, high);
  if (atLow === null || atHigh === null) return null;
  if (atLow < vo2max || atHigh > vo2max) return null;
  for (let step = 0; step < 60; step += 1) {
    const middle = (low + high) / 2;
    const estimate = raceEquivalentVo2max(distanceMeters, middle);
    if (estimate === null) return null;
    if (estimate > vo2max) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

export type PrognosisRow = {
  id: PrognosisDistanceId;
  label: string;
  distanceKm: number;
  /** Shape-adjusted prediction. */
  timeSeconds: number;
  /** Prediction from VO2max alone, without the shape adjustment. */
  flatTimeSeconds: number;
  paceSecondsPerKm: number;
  flatPaceSecondsPerKm: number;
  /** Positive means shape slows the prediction. */
  shapeAdjustmentPercent: number;
  requiredShape: number;
};

/** Shape-adjusted race prognosis table for every standard distance. */
export function buildPrognosisTable(
  vo2max: number,
  shapePercent: number,
): PrognosisRow[] {
  const rows: PrognosisRow[] = [];
  for (const option of PROGNOSIS_DISTANCE_OPTIONS) {
    const factor = shapeAdjustmentForDistance(option.km, shapePercent);
    const timeSeconds = vo2maxRaceTime(vo2max * factor, option.km);
    const flatTimeSeconds = vo2maxRaceTime(vo2max, option.km);
    if (timeSeconds === null || flatTimeSeconds === null) continue;
    rows.push({
      id: option.id,
      label: option.label,
      distanceKm: option.km,
      timeSeconds,
      flatTimeSeconds,
      paceSecondsPerKm: timeSeconds / option.km,
      flatPaceSecondsPerKm: flatTimeSeconds / option.km,
      shapeAdjustmentPercent:
        flatTimeSeconds > 0 ? ((timeSeconds - flatTimeSeconds) / flatTimeSeconds) * 100 : 0,
      requiredShape: Math.pow(option.km, 1.23),
    });
  }
  return rows;
}

/* -------------------------------------------------------------------------- */
/* Other prediction models                                                    */
/* -------------------------------------------------------------------------- */

/** Riegel: T2 = T1 × (D2 / D1)^1.06. Distances in metres, time in seconds. */
export function predictRiegel(
  referenceMeters: number,
  referenceSeconds: number,
  targetMeters: number,
): number | null {
  if (
    !(referenceMeters > 0) ||
    !(referenceSeconds > 0) ||
    !(targetMeters > 0)
  ) {
    return null;
  }
  return referenceSeconds * Math.pow(targetMeters / referenceMeters, 1.06);
}

function cameronFactor(distanceMeters: number): number {
  return (
    13.49681 -
    0.000030363 * distanceMeters +
    835.7114 / Math.pow(distanceMeters, 0.7905)
  );
}

/** Dave Cameron's race prediction model. Distances in metres. */
export function predictCameron(
  referenceMeters: number,
  referenceSeconds: number,
  targetMeters: number,
): number | null {
  if (
    !(referenceMeters > 0) ||
    !(referenceSeconds > 0) ||
    !(targetMeters > 0)
  ) {
    return null;
  }
  const factor = cameronFactor(referenceMeters) / cameronFactor(targetMeters);
  const seconds =
    referenceSeconds * (targetMeters / referenceMeters) * factor;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

function from1500To3000(timeSeconds: number, backwards = false): number {
  return backwards ? (timeSeconds - 20) / 2 : timeSeconds * 2 + 20;
}
function from3000To5k(timeSeconds: number, backwards = false): number {
  return backwards
    ? timeSeconds / 1.666 - 20
    : (timeSeconds + 20) * 1.666;
}
function from5kTo10k(timeSeconds: number, backwards = false): number {
  return backwards ? (timeSeconds - 60) / 2 : timeSeconds * 2 + 60;
}
function from10kToHalf(timeSeconds: number, backwards = false): number {
  return backwards ? timeSeconds / 2.21 : timeSeconds * 2.21;
}
function fromHalfToMarathon(timeSeconds: number, backwards = false): number {
  return backwards ? timeSeconds / 2.11 : timeSeconds * 2.11;
}
function fromMarathonTo100k(timeSeconds: number): number {
  return timeSeconds * 3 - Math.max(0, 3 * 3600 - timeSeconds);
}

/**
 * Herbert Steffny's race prediction ("Das große Laufbuch"): piecewise linear
 * paces between standard distances, anchored on the 10 km equivalent.
 * Distances in kilometres, time in seconds.
 */
export function predictSteffny(
  referenceKm: number,
  referenceSeconds: number,
  targetKm: number,
): number | null {
  if (
    !(referenceKm > 0) ||
    !(referenceSeconds > 0) ||
    !(targetKm > 0) ||
    !Number.isFinite(referenceKm) ||
    !Number.isFinite(referenceSeconds) ||
    !Number.isFinite(targetKm)
  ) {
    return null;
  }
  // Move the reference result to the nearest standard distance around 10 km.
  let distance = referenceKm;
  let time = referenceSeconds;
  if (distance < 10) {
    if (distance <= 2.25) {
      time = from1500To3000((1.5 * time) / distance);
      distance = 3;
    }
    if (distance <= 4) {
      time = from3000To5k((3 * time) / distance);
      distance = 5;
    }
    if (distance <= 7.5) {
      time = from5kTo10k((5 * time) / distance);
      distance = 10;
    }
  } else {
    if (distance >= 31.6) {
      time = fromHalfToMarathon((42.195 * time) / distance, true);
      distance = 21.0975;
    }
    if (distance >= 15.55) {
      time = from10kToHalf((21.0975 * time) / distance, true);
      distance = 10;
    }
  }
  const pace10 = time / distance;
  if (!(pace10 > 150)) return null;

  const pace5k = from5kTo10k(10 * pace10, true) / 5;
  const pace3k = from3000To5k(5 * pace5k, true) / 3;
  const pace1500 = from1500To3000(3 * pace3k, true) / 1.5;
  const paceHalf = from10kToHalf(10 * pace10) / 21.0975;
  const paceMarathon = fromHalfToMarathon(21.0975 * paceHalf) / 42.195;
  const pace100k = fromMarathonTo100k(42.195 * paceMarathon) / 100;

  const anchors: [number, number][] = [
    [1.5, pace1500],
    [3, pace3k],
    [5, pace5k],
    [10, pace10],
    [21.0975, paceHalf],
    [42.195, paceMarathon],
    [100, pace100k],
  ];
  const first = anchors[0]!;
  const last = anchors[anchors.length - 1]!;
  if (targetKm <= first[0]) return targetKm * first[1];
  if (targetKm >= last[0]) return targetKm * last[1];
  for (let index = 1; index < anchors.length; index += 1) {
    const upper = anchors[index]!;
    const lower = anchors[index - 1]!;
    if (targetKm <= upper[0]) {
      const pace =
        lower[1] +
        ((upper[1] - lower[1]) * (targetKm - lower[0])) /
          (upper[0] - lower[0]);
      return targetKm * pace;
    }
  }
  return targetKm * last[1];
}

/**
 * Robert Bock's Competitive Performance Predictor: fit T = K × D^E through
 * two results at clearly different distances. Distances in km.
 */
export function predictBock(
  reference1Km: number,
  reference1Seconds: number,
  reference2Km: number,
  reference2Seconds: number,
  targetKm: number,
): number | null {
  if (
    !(reference1Km > 0) ||
    !(reference2Km > 0) ||
    !(reference1Seconds > 0) ||
    !(reference2Seconds > 0) ||
    !(targetKm > 0) ||
    reference1Km === reference2Km
  ) {
    return null;
  }
  let d1 = reference1Km;
  let t1 = reference1Seconds;
  let d2 = reference2Km;
  let t2 = reference2Seconds;
  if (d1 > d2) {
    [d1, t1, d2, t2] = [d2, t2, d1, t1];
  }
  const exponent = Math.log(t2 / t1) / Math.log(d2 / d1);
  const k = t2 / Math.pow(d2, exponent);
  if (!(k > 132 && k < 1800 && exponent > 1 && exponent < 2)) return null;
  const seconds = k * Math.pow(targetKm, exponent);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/* -------------------------------------------------------------------------- */
/* Model comparison from a race result                                        */
/* -------------------------------------------------------------------------- */

export const MODEL_COMPARISON_TARGETS = [
  { id: "5k", label: "5K", km: 5 },
  { id: "10k", label: "10K", km: 10 },
  { id: "half", label: "Half marathon", km: 21.0975 },
  { id: "marathon", label: "Marathon", km: 42.195 },
] as const;

export type ModelComparisonRow = {
  id: string;
  label: string;
  km: number;
  vo2max: number | null;
  riegel: number | null;
  cameron: number | null;
  steffny: number | null;
};

/**
 * Compare prediction models from one reference result. The VO2max column
 * converts the result to an effective VO2max and back to each distance, so it
 * matches the Daniels–Gilbert table.
 */
export function compareModelsFromResult(
  referenceKm: number,
  referenceSeconds: number,
): ModelComparisonRow[] {
  if (!(referenceKm > 0) || !(referenceSeconds > 0)) return [];
  const vo2max = raceEquivalentVo2max(referenceKm * 1_000, referenceSeconds);
  return MODEL_COMPARISON_TARGETS.map((target) => ({
    id: target.id,
    label: target.label,
    km: target.km,
    vo2max: vo2max !== null ? vo2maxRaceTime(vo2max, target.km) : null,
    riegel: predictRiegel(referenceKm * 1_000, referenceSeconds, target.km * 1_000),
    cameron: predictCameron(
      referenceKm * 1_000,
      referenceSeconds,
      target.km * 1_000,
    ),
    steffny: predictSteffny(referenceKm, referenceSeconds, target.km),
  }));
}
