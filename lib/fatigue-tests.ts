import { dateKeyFromDateTime, type DateKey } from "@/lib/date-keys";
import type { ActivityStreams, ActivitySummary } from "@/lib/intervals/types";
import { getSportGroup } from "@/lib/sports";
import { formatPace, formatSpeed, type UnitSystem } from "@/lib/units";

/**
 * Sub-maximal fatigue tests: steady efforts repeated regularly at the same
 * power or pace. Changes in heart rate, heart-rate drift, recovery after the
 * effort, and RPE at the same output show fitness and accumulated fatigue.
 *
 * Detection is deterministic and runs on the device from activity streams.
 */

export type FatigueTestSport = "run" | "ride";
export type FatigueTestMetric = "power" | "speed";

export const FATIGUE_TEST_DURATIONS_MINUTES = [10, 20, 30, 60] as const;
export const FATIGUE_HISTORY_DAYS = 180;
export const FATIGUE_MAX_ACTIVITIES = 40;

const POWER_CV_LIMIT = 0.05;
const SPEED_CV_LIMIT = 0.04;
const MIN_HR_COVERAGE = 0.7;
const MIN_PRIMARY_COVERAGE = 0.6;
const MIN_WINDOW_SAMPLES = 6;
const WARMUP_SKIP_SECONDS = 300;
const WARMUP_NEEDED_SECONDS = 900;
const DURATION_TOLERANCE_SECONDS = 45;
const DURATION_TOLERANCE_SHARE = 0.05;
const RECOVERY_TARGET_TOLERANCE_SECONDS = 20;

/** One detected steady effort that can serve as a fatigue test. */
export type SteadyEffort = {
  activityId: string;
  activityName: string;
  date: DateKey;
  startDateLocal: string | null;
  sport: FatigueTestSport;
  metric: FatigueTestMetric;
  durationMinutes: number;
  durationSeconds: number;
  avgPowerWatts: number | null;
  avgSpeedMps: number | null;
  paceSecondsPerKm: number | null;
  coefficientOfVariationPercent: number;
  avgHeartRate: number;
  firstHalfHeartRate: number;
  secondHalfHeartRate: number;
  /** Second-half heart rate minus first-half heart rate, as a percent. */
  hrDriftPercent: number;
  /** Watts per heartbeat for power; metres per beat for pace or speed. */
  efficiency: number;
  /** Heart-rate drop 60 s after the effort ends. Null without post-effort data. */
  hrRecovery60: number | null;
  /** Heart-rate drop 120 s after the effort ends. Null without post-effort data. */
  hrRecovery120: number | null;
  rpe: number | null;
};

export type FatigueTestSignal = "baseline" | "fatigue" | "fitness" | "steady";

export type AnalyzedTestEffort = SteadyEffort & {
  /** Percent difference of output (power or speed) from the series baseline. */
  outputDeltaPercent: number;
  /** Average heart rate minus baseline, in bpm. */
  hrDelta: number | null;
  /** Efficiency percent change from baseline. Positive is better. */
  efficiencyDeltaPercent: number | null;
  /** RPE minus baseline RPE. Null when either value is missing. */
  rpeDelta: number | null;
  /** Recovery at 60 s minus baseline recovery, in bpm. Negative is worse. */
  recoveryDelta: number | null;
  /** HR drift percent minus baseline drift. Positive is worse. */
  driftDelta: number | null;
  signal: FatigueTestSignal;
  signalLabel: string;
  reasons: string[];
};

export type FatigueTestSeriesStatus = "fatigue" | "improving" | "steady";

export type FatigueTestSeries = {
  id: string;
  label: string;
  sport: FatigueTestSport;
  metric: FatigueTestMetric;
  durationMinutes: number;
  /** Oldest first. */
  efforts: AnalyzedTestEffort[];
  baseline: {
    effortCount: number;
    avgHeartRate: number;
    efficiency: number;
    output: number;
    rpe: number | null;
  };
  latest: AnalyzedTestEffort;
  status: FatigueTestSeriesStatus;
  statusLabel: string;
  summary: string;
  recommendation: string;
};

export type DetectSteadyOptions = {
  durationsMinutes?: readonly number[];
  skipWarmupSeconds?: number;
};

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function positiveOrNull(value: unknown): number | null {
  const number = finiteOrNull(value);
  return number !== null && number > 0 ? number : null;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function average(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  let total = 0;
  for (const value of values) total += value;
  return total / values.length;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? null;
  const low = sorted[middle - 1] ?? 0;
  const high = sorted[middle] ?? 0;
  return (low + high) / 2;
}

/** True when an activity summary can supply stream data for a fatigue test. */
export function isFatigueTestCandidate(activity: ActivitySummary): boolean {
  if (activity.limited) return false;
  const group = getSportGroup(activity.type);
  if (group !== "run" && group !== "ride") return false;
  const time = activity.movingTimeSeconds;
  if (time === null || time < FATIGUE_TEST_DURATIONS_MINUTES[0] * 60) {
    return false;
  }
  return dateKeyFromDateTime(activity.startDateLocal) !== null ||
    dateKeyFromDateTime(activity.startDate) !== null;
}

function activitySport(type: string | null): FatigueTestSport | null {
  const group = getSportGroup(type);
  if (group === "run") return "run";
  if (group === "ride") return "ride";
  return null;
}

function activityDate(
  input: { startDateLocal?: string | null; startDate?: string | null },
): DateKey | null {
  return (
    dateKeyFromDateTime(input.startDateLocal) ??
    dateKeyFromDateTime(input.startDate) ??
    null
  );
}

function cleanRpe(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < 1 || value > 10) return null;
  return value;
}

type Prefix = { sum: number; sq: number; count: number };

const EMPTY_PREFIX: Prefix = { sum: 0, sq: 0, count: 0 };

function buildPrefix(values: readonly (number | null)[], count: number): Prefix[] {
  const prefix: Prefix[] = [{ ...EMPTY_PREFIX }];
  let sum = 0;
  let sq = 0;
  let valid = 0;
  for (let index = 0; index < count; index += 1) {
    const value = values[index];
    if (
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= 0
    ) {
      sum += value;
      sq += value * value;
      valid += 1;
    }
    prefix.push({ sum, sq, count: valid });
  }
  return prefix;
}

function buildHrPrefix(
  values: readonly (number | null)[],
  count: number,
): Prefix[] {
  const prefix: Prefix[] = [{ ...EMPTY_PREFIX }];
  let sum = 0;
  let sq = 0;
  let valid = 0;
  for (let index = 0; index < count; index += 1) {
    const value = values[index];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      sum += value;
      sq += value * value;
      valid += 1;
    }
    prefix.push({ sum, sq, count: valid });
  }
  return prefix;
}

function rangePrefix(
  prefix: readonly Prefix[],
  start: number,
  endInclusive: number,
): Prefix {
  if (endInclusive < start) return { ...EMPTY_PREFIX };
  const before = prefix[start] ?? EMPTY_PREFIX;
  const after = prefix[endInclusive + 1] ?? before;
  return {
    sum: after.sum - before.sum,
    sq: after.sq - before.sq,
    count: after.count - before.count,
  };
}

function meanOfRange(
  prefix: readonly Prefix[],
  start: number,
  endInclusive: number,
): number | null {
  const range = rangePrefix(prefix, start, endInclusive);
  if (range.count === 0) return null;
  return range.sum / range.count;
}

function coverage(
  prefix: readonly Prefix[],
  start: number,
  endInclusive: number,
): number {
  const samples = endInclusive - start + 1;
  if (samples <= 0) return 0;
  return rangePrefix(prefix, start, endInclusive).count / samples;
}

function validCount(prefix: readonly Prefix[]): number {
  return (prefix[prefix.length - 1] ?? EMPTY_PREFIX).count;
}

function pickPrimaryMetric(
  sport: FatigueTestSport,
  streams: StreamSubset,
  count: number,
): FatigueTestMetric | null {
  const powerPrefix = buildPrefix(streams.watts ?? [], count);
  const speedPrefix = buildPrefix(streams.speed ?? [], count);
  const powerCoverage = count > 0 ? validCount(powerPrefix) / count : 0;
  const speedCoverage = count > 0 ? validCount(speedPrefix) / count : 0;
  const order: FatigueTestMetric[] =
    sport === "ride" ? ["power", "speed"] : ["speed", "power"];
  for (const metric of order) {
    const share = metric === "power" ? powerCoverage : speedCoverage;
    if (share >= MIN_PRIMARY_COVERAGE) return metric;
  }
  return null;
}

type StreamSubset = Partial<
  Pick<ActivityStreams, "time" | "watts" | "speed" | "heartrate">
>;

type WindowResult = {
  startIndex: number;
  endIndex: number;
  cv: number;
  avgPrimary: number;
  avgHeartRate: number;
  firstHalfHeartRate: number;
  secondHalfHeartRate: number;
};

function findBestWindowForDuration(input: {
  times: readonly number[];
  count: number;
  durationSeconds: number;
  cvLimit: number;
  primaryPrefix: readonly Prefix[];
  hrPrefix: readonly Prefix[];
  skipWarmupSeconds: number;
}): WindowResult | null {
  const {
    times,
    count,
    durationSeconds,
    cvLimit,
    primaryPrefix,
    hrPrefix,
    skipWarmupSeconds,
  } = input;
  if (count < MIN_WINDOW_SAMPLES) return null;
  const firstTime = times[0];
  const lastTime = times[count - 1];
  if (firstTime === undefined || lastTime === undefined) return null;
  const span = lastTime - firstTime;
  if (span < durationSeconds) return null;
  // Skip the opening minutes only when the activity is long enough that a
  // warm-up likely sits before the steady effort.
  const warmup =
    span >= durationSeconds + WARMUP_NEEDED_SECONDS ? skipWarmupSeconds : 0;
  const tolerance = Math.max(
    DURATION_TOLERANCE_SECONDS,
    durationSeconds * DURATION_TOLERANCE_SHARE,
  );

  let best: WindowResult | null = null;
  let end = 0;
  for (let start = 0; start < count; start += 1) {
    const startTime = times[start];
    if (startTime === undefined) continue;
    if (startTime - firstTime < warmup) {
      continue;
    }
    if (end < start) end = start;
    const target = startTime + durationSeconds;
    while (end + 1 < count) {
      const nextTime = times[end + 1];
      if (nextTime === undefined || nextTime > target + tolerance) break;
      end += 1;
    }
    // Keep the end at the sample closest to the target length.
    while (end > start) {
      const currentTime = times[end] ?? 0;
      const previousTime = times[end - 1] ?? 0;
      if (
        Math.abs(previousTime - target) <= Math.abs(currentTime - target)
      ) {
        end -= 1;
      } else {
        break;
      }
    }
    const endTime = times[end];
    if (endTime === undefined) continue;
    const length = endTime - startTime;
    if (Math.abs(length - durationSeconds) > tolerance) continue;
    if (end - start + 1 < MIN_WINDOW_SAMPLES) continue;

    if (coverage(hrPrefix, start, end) < MIN_HR_COVERAGE) continue;
    if (coverage(primaryPrefix, start, end) < MIN_PRIMARY_COVERAGE) continue;
    const primaryRange = rangePrefix(primaryPrefix, start, end);
    if (primaryRange.count === 0) continue;
    const mean = primaryRange.sum / primaryRange.count;
    if (!(mean > 0)) continue;
    const variance = Math.max(
      0,
      primaryRange.sq / primaryRange.count - mean * mean,
    );
    const cv = Math.sqrt(variance) / mean;
    if (cv > cvLimit) continue;
    if (best && cv >= best.cv) continue;

    const avgHeartRate = meanOfRange(hrPrefix, start, end) ?? 0;
    const middleTime = startTime + length / 2;
    let middleIndex = end + 1;
    for (let index = start; index <= end; index += 1) {
      const time = times[index];
      if (time !== undefined && time >= middleTime) {
        middleIndex = index;
        break;
      }
    }
    const firstHalf =
      meanOfRange(hrPrefix, start, Math.min(end, middleIndex - 1)) ??
      avgHeartRate;
    const secondHalf =
      meanOfRange(hrPrefix, Math.max(start, middleIndex), end) ?? avgHeartRate;
    best = {
      startIndex: start,
      endIndex: end,
      cv,
      avgPrimary: mean,
      avgHeartRate,
      firstHalfHeartRate: firstHalf,
      secondHalfHeartRate: secondHalf,
    };
  }
  return best;
}

function heartRateAtOffset(
  times: readonly number[],
  heartrate: readonly (number | null)[],
  count: number,
  fromIndex: number,
  targetTime: number,
  toleranceSeconds: number,
): number | null {
  let best: number | null = null;
  let bestGap = Number.POSITIVE_INFINITY;
  for (let index = fromIndex; index < count; index += 1) {
    const time = times[index];
    if (time === undefined) continue;
    if (time > targetTime + toleranceSeconds) break;
    const value = positiveOrNull(heartrate[index]);
    if (value === null) continue;
    const gap = Math.abs(time - targetTime);
    if (gap <= toleranceSeconds && gap < bestGap) {
      best = value;
      bestGap = gap;
    }
  }
  return best;
}

function endOfEffortHeartRate(
  times: readonly number[],
  heartrate: readonly (number | null)[],
  startIndex: number,
  endIndex: number,
  fallback: number,
): number {
  const endTime = times[endIndex];
  if (endTime === undefined) return fallback;
  let sum = 0;
  let count = 0;
  for (let index = endIndex; index >= startIndex; index -= 1) {
    const time = times[index];
    if (time === undefined) continue;
    if (endTime - time > 30) break;
    const value = positiveOrNull(heartrate[index]);
    if (value === null) continue;
    sum += value;
    count += 1;
  }
  return count > 0 ? sum / count : fallback;
}

function buildEffort(input: {
  activity: { id: string; name: string; type: string | null; startDateLocal: string | null; startDate?: string | null; rpe?: number | null };
  sport: FatigueTestSport;
  metric: FatigueTestMetric;
  durationMinutes: number;
  durationSeconds: number;
  times: readonly number[];
  count: number;
  heartrate: readonly (number | null)[];
  window: WindowResult;
}): SteadyEffort | null {
  const {
    activity,
    sport,
    metric,
    durationMinutes,
    durationSeconds,
    times,
    count,
    heartrate,
    window,
  } = input;
  const date = activityDate(activity);
  if (!date) return null;
  const { startIndex, endIndex, avgPrimary, avgHeartRate } = window;
  if (!(avgHeartRate > 0)) return null;
  const avgPowerWatts = metric === "power" ? round(avgPrimary, 1) : null;
  const avgSpeedMps = metric === "speed" ? round(avgPrimary, 3) : null;
  const efficiency =
    metric === "power" ? avgPrimary / avgHeartRate : (avgPrimary * 60) / avgHeartRate;
  const first = window.firstHalfHeartRate;
  const second = window.secondHalfHeartRate;
  const drift = first > 0 ? ((second - first) / first) * 100 : 0;

  const endTime = times[endIndex] ?? 0;
  const endHeartRate = endOfEffortHeartRate(
    times,
    heartrate,
    startIndex,
    endIndex,
    avgHeartRate,
  );
  const hr60 = heartRateAtOffset(
    times,
    heartrate,
    count,
    endIndex + 1,
    endTime + 60,
    RECOVERY_TARGET_TOLERANCE_SECONDS,
  );
  const hr120 = heartRateAtOffset(
    times,
    heartrate,
    count,
    endIndex + 1,
    endTime + 120,
    RECOVERY_TARGET_TOLERANCE_SECONDS,
  );
  // Recovery needs a sample after the effort; without it the field stays null.
  const hasPostData =
    endTime + 30 < (times[count - 1] ?? endTime) + 0.001 &&
    endIndex + 1 < count;
  const hrRecovery60 =
    hasPostData && hr60 !== null ? round(endHeartRate - hr60, 1) : null;
  const hrRecovery120 =
    hasPostData && hr120 !== null ? round(endHeartRate - hr120, 1) : null;

  return {
    activityId: activity.id,
    activityName: activity.name,
    date,
    startDateLocal: activity.startDateLocal,
    sport,
    metric,
    durationMinutes,
    durationSeconds,
    avgPowerWatts,
    avgSpeedMps,
    paceSecondsPerKm:
      avgSpeedMps !== null && avgSpeedMps > 0 ? 1000 / avgSpeedMps : null,
    coefficientOfVariationPercent: round(window.cv * 100, 2),
    avgHeartRate: round(avgHeartRate, 1),
    firstHalfHeartRate: round(first, 1),
    secondHalfHeartRate: round(second, 1),
    hrDriftPercent: round(drift, 2),
    efficiency: round(efficiency, 4),
    hrRecovery60,
    hrRecovery120,
    rpe: cleanRpe(activity.rpe),
  };
}

/**
 * Find steady efforts for each test length in one activity's streams. Each
 * length returns at most one effort: the steadiest qualifying window. The
 * primary stream is power for rides (speed when power is missing) and speed
 * for runs.
 */
export function detectSteadyEfforts(
  activity: {
    id: string;
    name: string;
    type: string | null;
    startDateLocal: string | null;
    startDate?: string | null;
    rpe?: number | null;
  },
  streams: StreamSubset | null | undefined,
  options: DetectSteadyOptions = {},
): SteadyEffort[] {
  if (!streams) return [];
  const sport = activitySport(activity.type);
  if (!sport) return [];
  const times = streams.time ?? [];
  const count = times.length;
  if (count < MIN_WINDOW_SAMPLES) return [];
  const metric = pickPrimaryMetric(sport, streams, count);
  if (!metric) return [];

  const primaryValues = (metric === "power" ? streams.watts : streams.speed) ?? [];
  const heartrate = streams.heartrate ?? [];
  const primaryPrefix = buildPrefix(primaryValues, count);
  const hrPrefix = buildHrPrefix(heartrate, count);
  const durations = options.durationsMinutes ?? FATIGUE_TEST_DURATIONS_MINUTES;
  const skipWarmupSeconds = options.skipWarmupSeconds ?? WARMUP_SKIP_SECONDS;
  const cvLimit = metric === "power" ? POWER_CV_LIMIT : SPEED_CV_LIMIT;

  const efforts: SteadyEffort[] = [];
  for (const minutes of durations) {
    if (!Number.isFinite(minutes) || minutes < 10 || minutes > 120) continue;
    const durationSeconds = Math.round(minutes * 60);
    const window = findBestWindowForDuration({
      times,
      count,
      durationSeconds,
      cvLimit,
      primaryPrefix,
      hrPrefix,
      skipWarmupSeconds,
    });
    if (!window) continue;
    const effort = buildEffort({
      activity,
      sport,
      metric,
      durationMinutes: minutes,
      durationSeconds,
      times,
      count,
      heartrate,
      window,
    });
    if (effort) efforts.push(effort);
  }
  return efforts;
}

/* -------------------------------------------------------------------------- */
/* Grouping and analysis                                                      */
/* -------------------------------------------------------------------------- */

function effortOutput(effort: Pick<SteadyEffort, "metric" | "avgPowerWatts" | "avgSpeedMps">): number {
  return effort.metric === "power"
    ? (effort.avgPowerWatts ?? 0)
    : (effort.avgSpeedMps ?? 0);
}

function outputTolerance(metric: FatigueTestMetric): number {
  return metric === "power" ? 0.05 : 0.04;
}

/** Effort intensity tolerance in percent, for "same output" comparisons. */
function outputTolerancePercent(metric: FatigueTestMetric): number {
  return outputTolerance(metric) * 100 + 1;
}

function sortEfforts<T extends Pick<SteadyEffort, "date" | "startDateLocal">>(
  efforts: readonly T[],
): T[] {
  return [...efforts].sort((a, b) => {
    const byDate = a.date.localeCompare(b.date);
    if (byDate !== 0) return byDate;
    return (a.startDateLocal ?? "").localeCompare(b.startDateLocal ?? "");
  });
}

function seriesLabel(sport: FatigueTestSport, durationMinutes: number, metric: FatigueTestMetric): string {
  const sportLabel = sport === "ride" ? "Ride" : "Run";
  const metricLabel = metric === "power" ? "power" : sport === "run" ? "pace" : "speed";
  return `${sportLabel} · ${durationMinutes} min ${metricLabel}`;
}

function formatSigned(value: number, digits = 0): string {
  const rounded = round(value, digits);
  if (rounded > 0) return `+${rounded}`;
  return String(rounded);
}

function analyzeSeries(
  base: Omit<FatigueTestSeries, "efforts" | "baseline" | "latest" | "status" | "statusLabel" | "summary" | "recommendation" | "label"> & { efforts: SteadyEffort[] },
): FatigueTestSeries | null {
  const efforts = sortEfforts(base.efforts);
  if (efforts.length < 2) return null;
  const baselineCount = Math.min(3, Math.max(1, efforts.length - 2));
  const baselineEfforts = efforts.slice(0, baselineCount);
  const tolerance = outputTolerancePercent(base.metric);

  const baselineOutput = average(baselineEfforts.map(effortOutput)) ?? 0;
  const baselineHr = average(baselineEfforts.map((effort) => effort.avgHeartRate)) ?? 0;
  const baselineEfficiency = average(baselineEfforts.map((effort) => effort.efficiency)) ?? 0;
  const baselineRpe = average(
    baselineEfforts
      .map((effort) => effort.rpe)
      .filter((value): value is number => value !== null),
  );
  const baselineRecovery = average(
    baselineEfforts
      .map((effort) => effort.hrRecovery60)
      .filter((value): value is number => value !== null),
  );
  const baselineDrift = average(baselineEfforts.map((effort) => effort.hrDriftPercent)) ?? 0;

  const analyzed: AnalyzedTestEffort[] = efforts.map((effort, index) => {
    const output = effortOutput(effort);
    const outputDeltaPercent =
      baselineOutput > 0 ? ((output - baselineOutput) / baselineOutput) * 100 : 0;
    const hrDelta = round(effort.avgHeartRate - baselineHr, 1);
    const efficiencyDeltaPercent =
      baselineEfficiency > 0
        ? ((effort.efficiency - baselineEfficiency) / baselineEfficiency) * 100
        : null;
    const rpeDelta =
      effort.rpe !== null && baselineRpe !== null
        ? round(effort.rpe - baselineRpe, 1)
        : null;
    const recoveryDelta =
      effort.hrRecovery60 !== null && baselineRecovery !== null
        ? round(effort.hrRecovery60 - baselineRecovery, 1)
        : null;
    const driftDelta = round(effort.hrDriftPercent - baselineDrift, 1);

    const reasons: string[] = [];
    let signal: FatigueTestSignal = "steady";
    let signalLabel = "In line with baseline";

    if (index < baselineCount) {
      return {
        ...effort,
        outputDeltaPercent: round(outputDeltaPercent, 1),
        hrDelta: null,
        efficiencyDeltaPercent: null,
        rpeDelta: null,
        recoveryDelta: null,
        driftDelta: null,
        signal: "baseline",
        signalLabel: "Baseline",
        reasons: ["Sets the reference for later tests."],
      };
    }

    const sameOutput = Math.abs(outputDeltaPercent) <= tolerance;
    let fatigueFlags = 0;
    let fitnessFlags = 0;

    if (hrDelta >= 3 && sameOutput) {
      fatigueFlags += 1;
      reasons.push(
        `Average heart rate is ${Math.round(hrDelta)} bpm above baseline at the same output.`,
      );
    } else if (hrDelta <= -3 && sameOutput) {
      fitnessFlags += 1;
      reasons.push(
        `Average heart rate is ${Math.round(Math.abs(hrDelta))} bpm below baseline at the same output.`,
      );
    } else if (hrDelta >= 3) {
      reasons.push(
        `Average heart rate is ${Math.round(hrDelta)} bpm above baseline with output ${formatSigned(outputDeltaPercent, 1)}% vs baseline.`,
      );
    }

    if (rpeDelta !== null && rpeDelta >= 1) {
      fatigueFlags += 1;
      reasons.push(`RPE is ${formatSigned(rpeDelta, 1)} points above baseline.`);
    } else if (rpeDelta !== null && rpeDelta <= -1) {
      fitnessFlags += 1;
      reasons.push(`RPE is ${formatSigned(rpeDelta, 1)} points below baseline.`);
    }

    if (recoveryDelta !== null && recoveryDelta <= -5) {
      fatigueFlags += 1;
      reasons.push(
        `Heart rate fell ${Math.abs(Math.round(recoveryDelta))} fewer beats in the first minute after the effort than baseline.`,
      );
    } else if (recoveryDelta !== null && recoveryDelta >= 5) {
      fitnessFlags += 1;
      reasons.push(
        `Heart rate fell ${Math.round(recoveryDelta)} more beats in the first minute after the effort than baseline.`,
      );
    }

    if (driftDelta >= 2.5) {
      fatigueFlags += 1;
      reasons.push(
        `Heart-rate drift is ${formatSigned(driftDelta, 1)} points higher than baseline.`,
      );
    } else if (driftDelta <= -2.5) {
      fitnessFlags += 1;
      reasons.push(
        `Heart-rate drift is ${Math.abs(round(driftDelta, 1))} points lower than baseline.`,
      );
    }

    if (
      efficiencyDeltaPercent !== null &&
      efficiencyDeltaPercent <= -2.5 &&
      sameOutput &&
      hrDelta < 3
    ) {
      // Same output, lower efficiency: caught above when HR rose, kept here
      // for cases where HR stayed similar but output fell within tolerance.
      if (hrDelta >= 1) {
        fatigueFlags += 1;
        reasons.push(
          `Efficiency is ${Math.abs(round(efficiencyDeltaPercent, 1))}% below baseline.`,
        );
      }
    }
    if (
      efficiencyDeltaPercent !== null &&
      efficiencyDeltaPercent >= 2 &&
      hrDelta <= 1 &&
      outputDeltaPercent >= -tolerance
    ) {
      fitnessFlags += 1;
      reasons.push(
        `Efficiency is ${formatSigned(efficiencyDeltaPercent, 1)}% vs baseline (${formatEfficiencyValue(base.metric, effort.efficiency)}).`,
      );
    }

    if (fatigueFlags > 0 && fatigueFlags >= fitnessFlags) {
      signal = "fatigue";
      signalLabel = "Fatigue signal";
    } else if (fitnessFlags > 0) {
      signal = "fitness";
      signalLabel = "Fitter than baseline";
    } else if (reasons.length === 0) {
      reasons.push(
        `Heart rate, RPE, drift, and recovery are within normal range of baseline (output ${formatSigned(outputDeltaPercent, 1)}%).`,
      );
    }

    return {
      ...effort,
      outputDeltaPercent: round(outputDeltaPercent, 1),
      hrDelta,
      efficiencyDeltaPercent:
        efficiencyDeltaPercent === null ? null : round(efficiencyDeltaPercent, 1),
      rpeDelta,
      recoveryDelta,
      driftDelta,
      signal,
      signalLabel,
      reasons,
    };
  });

  const latest = analyzed[analyzed.length - 1];
  if (!latest) return null;
  const status: FatigueTestSeriesStatus =
    latest.signal === "fatigue"
      ? "fatigue"
      : latest.signal === "fitness"
        ? "improving"
        : "steady";
  const { statusLabel, summary, recommendation } = summarizeStatus({
    status,
    sport: base.sport,
    durationMinutes: base.durationMinutes,
    latest,
    baselineEfficiency,
  });

  return {
    ...base,
    label: seriesLabel(base.sport, base.durationMinutes, base.metric),
    efforts: analyzed,
    baseline: {
      effortCount: baselineCount,
      avgHeartRate: round(baselineHr, 1),
      efficiency: round(baselineEfficiency, 4),
      output: round(baselineOutput, 3),
      rpe: baselineRpe === null ? null : round(baselineRpe, 1),
    },
    latest,
    status,
    statusLabel,
    summary,
    recommendation,
  };
}

function formatEfficiencyValue(metric: FatigueTestMetric, value: number): string {
  return metric === "power" ? `${value.toFixed(2)} W/bpm` : `${value.toFixed(2)} m/beat`;
}

function summarizeStatus(input: {
  status: FatigueTestSeriesStatus;
  sport: FatigueTestSport;
  durationMinutes: number;
  latest: AnalyzedTestEffort;
  baselineEfficiency: number;
}): { statusLabel: string; summary: string; recommendation: string } {
  const { status, sport, durationMinutes, latest, baselineEfficiency } = input;
  const hrDelta = latest.hrDelta ?? 0;
  if (status === "fatigue") {
    const parts: string[] = [];
    if (hrDelta >= 3) {
      parts.push(
        `heart rate is ${Math.round(hrDelta)} bpm higher than baseline at the same output`,
      );
    }
    if (latest.rpeDelta !== null && latest.rpeDelta >= 1) {
      parts.push(`RPE is ${formatSigned(latest.rpeDelta, 1)} points higher`);
    }
    if (latest.recoveryDelta !== null && latest.recoveryDelta <= -5) {
      parts.push(
        `heart-rate recovery is ${Math.abs(Math.round(latest.recoveryDelta))} bpm slower`,
      );
    }
    if (latest.driftDelta !== null && latest.driftDelta >= 2.5) {
      parts.push(`drift is ${formatSigned(latest.driftDelta, 1)} points higher`);
    }
    const detail = parts.length > 0 ? parts.join(", ") : "the same output costs more than it did at baseline";
    return {
      statusLabel: "Fatigue is showing",
      summary: `On the latest ${durationMinutes} min ${sport === "ride" ? "ride" : "run"} test, ${detail}. Changes like these at the same power or pace point to accumulated fatigue.`,
      recommendation:
        "Keep the next two or three days easy, protect sleep, and repeat this test when rested. A lower heart rate at the same output confirms the fatigue has cleared.",
    };
  }
  if (status === "improving") {
    const efficiencyDelta = latest.efficiencyDeltaPercent ?? 0;
    return {
      statusLabel: "Fitness is improving",
      summary: `Efficiency at the latest ${durationMinutes} min test is ${formatSigned(efficiencyDelta, 1)}% vs baseline (${formatEfficiencyValue(latest.metric, latest.efficiency)} vs ${formatEfficiencyValue(latest.metric, baselineEfficiency)}). You hold the same or more output for less heart-rate cost.`,
      recommendation:
        "Keep the current training rhythm. Repeat the test in two to three weeks under the same conditions to confirm the trend.",
    };
  }
  return {
    statusLabel: "Holding steady",
    summary: `Heart rate (${Math.round(latest.avgHeartRate)} bpm, ${formatSigned(hrDelta)} vs baseline), RPE, drift, and recovery are in line with your baseline for the ${durationMinutes} min test.`,
    recommendation:
      "Nothing points to unusual fatigue or a fitness jump. Repeat the test every two to three weeks at the same power or pace, time of day, and conditions.",
  };
}

/**
 * Group similar steady efforts into test series and analyze each against its
 * baseline. Efforts need the same sport, length, primary metric, and close
 * intensity to join one series. Series need at least two efforts.
 */
export function buildTestSeries(
  efforts: readonly SteadyEffort[],
): FatigueTestSeries[] {
  const valid = efforts.filter(
    (effort) =>
      (effort.metric === "power" ? (effort.avgPowerWatts ?? 0) > 0 : (effort.avgSpeedMps ?? 0) > 0) &&
      effort.avgHeartRate > 0 &&
      Number.isFinite(effort.efficiency) &&
      effort.efficiency > 0,
  );
  const byKey = new Map<string, SteadyEffort[]>();
  for (const effort of valid) {
    const key = `${effort.sport}|${effort.durationMinutes}|${effort.metric}`;
    const list = byKey.get(key);
    if (list) list.push(effort);
    else byKey.set(key, [effort]);
  }

  const series: FatigueTestSeries[] = [];
  for (const [key, list] of byKey) {
    const [sport, minutesText, metric] = key.split("|") as [
      FatigueTestSport,
      string,
      FatigueTestMetric,
    ];
    const durationMinutes = Number(minutesText);
    const tolerance = outputTolerance(metric);
    const sorted = sortEfforts(list);
    const clusters: { members: SteadyEffort[]; sum: number }[] = [];
    for (const effort of sorted) {
      const output = effortOutput(effort);
      const cluster = clusters.find((entry) => {
        const mean = entry.sum / entry.members.length;
        return mean > 0 && Math.abs(output - mean) / mean <= tolerance;
      });
      if (cluster) {
        cluster.members.push(effort);
        cluster.sum += output;
      } else {
        clusters.push({ members: [effort], sum: output });
      }
    }
    for (const cluster of clusters) {
      if (cluster.members.length < 2) continue;
      const analyzed = analyzeSeries({
        id: `${sport}-${durationMinutes}-${metric}-${series.length + 1}`,
        sport,
        metric,
        durationMinutes,
        efforts: cluster.members,
      });
      if (analyzed) series.push(analyzed);
    }
  }

  return series.sort((a, b) => {
    if (b.efforts.length !== a.efforts.length) return b.efforts.length - a.efforts.length;
    if (b.durationMinutes !== a.durationMinutes) return b.durationMinutes - a.durationMinutes;
    return a.label.localeCompare(b.label);
  });
}

/* -------------------------------------------------------------------------- */
/* Formatting helpers                                                         */
/* -------------------------------------------------------------------------- */

export function formatTestOutput(
  effort: Pick<SteadyEffort, "metric" | "avgPowerWatts" | "avgSpeedMps" | "paceSecondsPerKm">,
  unitSystem: UnitSystem,
  sport: FatigueTestSport = "ride",
): string {
  if (effort.metric === "power") {
    const watts = effort.avgPowerWatts;
    return watts === null ? "—" : `${Math.round(watts)} W`;
  }
  if (sport === "run") {
    return formatPace(effort.paceSecondsPerKm, unitSystem);
  }
  return formatSpeed(effort.avgSpeedMps, unitSystem);
}

export function formatEfficiency(
  effort: Pick<SteadyEffort, "metric" | "efficiency">,
): string {
  return formatEfficiencyValue(effort.metric, effort.efficiency);
}

export function formatTestDuration(minutes: number): string {
  return `${minutes} min`;
}

/** Median helper used by the UI for quick comparisons. */
export function medianOf(values: readonly number[]): number | null {
  return median(values);
}
