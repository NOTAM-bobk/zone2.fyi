import { getSportGroup, type SportGroupId } from "@/lib/sports";

/**
 * Training Stress Score (TSS) calculation.
 *
 * TSS turns one workout into a single load score: one hour at threshold
 * scores about 100. The score uses the best intensity source the session has:
 * power (TSS), speed or pace for runs and swims (rTSS), or heart rate (hrTSS).
 */

/** Intensity source behind one TSS estimate. */
export type TssSource = "power" | "pace" | "heart_rate";

export type TssThresholds = {
  /** Functional threshold power in watts. */
  ftpWatts: number | null;
  /** Lactate threshold heart rate in bpm. */
  lthr: number | null;
  /** Threshold pace in metres per second (3.333 is 5:00 per km). */
  thresholdPaceMps: number | null;
};

/** Per-sport threshold overrides, for example from intervals.icu sport settings. */
export type TssThresholdOverrides = Partial<
  Record<SportGroupId, Partial<TssThresholds>>
>;

export const DEFAULT_FTP_WATTS = 250;
export const DEFAULT_LTHR_BPM = 160;
/** Threshold pace of 5:00 per km. */
export const DEFAULT_RUN_THRESHOLD_PACE_MPS = 1_000 / 300;
/** Threshold pace of 1:45 per 100 m. */
export const DEFAULT_SWIM_THRESHOLD_PACE_MPS = 100 / 105;

/** Fallback thresholds used when no athlete thresholds are available. */
export const DEFAULT_TSS_THRESHOLDS: Record<SportGroupId, TssThresholds> = {
  run: {
    ftpWatts: DEFAULT_FTP_WATTS,
    lthr: DEFAULT_LTHR_BPM,
    thresholdPaceMps: DEFAULT_RUN_THRESHOLD_PACE_MPS,
  },
  ride: {
    ftpWatts: DEFAULT_FTP_WATTS,
    lthr: DEFAULT_LTHR_BPM,
    thresholdPaceMps: null,
  },
  swim: {
    ftpWatts: DEFAULT_FTP_WATTS,
    lthr: DEFAULT_LTHR_BPM,
    thresholdPaceMps: DEFAULT_SWIM_THRESHOLD_PACE_MPS,
  },
  strength: {
    ftpWatts: null,
    lthr: DEFAULT_LTHR_BPM,
    thresholdPaceMps: null,
  },
  walk: {
    ftpWatts: null,
    lthr: DEFAULT_LTHR_BPM,
    thresholdPaceMps: null,
  },
  other: {
    ftpWatts: DEFAULT_FTP_WATTS,
    lthr: DEFAULT_LTHR_BPM,
    thresholdPaceMps: null,
  },
};

/** Sports where pace against threshold pace gives a usable rTSS estimate. */
const PACE_TSS_GROUPS: ReadonlySet<SportGroupId> = new Set(["run", "swim"]);

/** True when the sport can use pace against threshold pace for rTSS. */
export function usesPaceTss(sport: string | null | undefined): boolean {
  return PACE_TSS_GROUPS.has(getSportGroup(sport ?? null));
}

/** Minimum moving speed (m/s) that counts as running or swimming pace. */
const MIN_MOVING_SPEED_MPS = 0.5;

/** Heart rates below this are resting readings, not a workout average. */
const MIN_WORKOUT_HEART_RATE_BPM = 60;

/** Rolling window behind normalized power and pace, in seconds. */
export const NORMALIZED_ROLLING_SECONDS = 30;

/** Longest stream used for one normalized value: 7 days. */
const MAX_NORMALIZED_SECONDS = 7 * 86_400;

/** Seconds a missing reading may hold its last value before it counts as a gap. */
const MAX_GAP_HOLD_SECONDS = 10;

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function positiveOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

/**
 * Training Stress Score from duration and intensity factor:
 * hours × intensity factor squared × 100. One hour at threshold (factor 1)
 * scores 100. Returns null for non-positive inputs or a score below 0.05.
 */
export function tssFromIntensity(
  durationSeconds: number,
  intensityFactor: number,
): number | null {
  if (!Number.isFinite(durationSeconds) || !Number.isFinite(intensityFactor)) {
    return null;
  }
  if (!(durationSeconds > 0) || !(intensityFactor > 0)) return null;
  const score = roundTo(
    (durationSeconds / 3_600) * intensityFactor * intensityFactor * 100,
    1,
  );
  return score > 0 ? score : null;
}

export type TssResult = {
  tss: number;
  intensityFactor: number;
};

function toResult(
  tss: number | null,
  intensityFactor: number,
): TssResult | null {
  return tss === null ? null : { tss, intensityFactor };
}

/** Power TSS: normalized power against functional threshold power. */
export function powerTss(input: {
  durationSeconds: number;
  normalizedPowerWatts: number | null;
  ftpWatts: number | null;
}): TssResult | null {
  const watts = positiveOrNull(input.normalizedPowerWatts);
  const ftp = positiveOrNull(input.ftpWatts);
  if (watts === null || ftp === null) return null;
  const intensityFactor = watts / ftp;
  return toResult(
    tssFromIntensity(input.durationSeconds, intensityFactor),
    intensityFactor,
  );
}

/** rTSS: normalized pace against threshold pace for runs and swims. */
export function paceRtss(input: {
  durationSeconds: number;
  normalizedPaceMps: number | null;
  thresholdPaceMps: number | null;
}): TssResult | null {
  const pace = positiveOrNull(input.normalizedPaceMps);
  const threshold = positiveOrNull(input.thresholdPaceMps);
  if (pace === null || threshold === null) return null;
  const intensityFactor = pace / threshold;
  return toResult(
    tssFromIntensity(input.durationSeconds, intensityFactor),
    intensityFactor,
  );
}

/** hrTSS: average heart rate against lactate threshold heart rate. */
export function hrTss(input: {
  durationSeconds: number;
  averageHeartRate: number | null;
  lthr: number | null;
}): TssResult | null {
  const heartRate = positiveOrNull(input.averageHeartRate);
  const lthr = positiveOrNull(input.lthr);
  if (
    heartRate === null ||
    lthr === null ||
    heartRate < MIN_WORKOUT_HEART_RATE_BPM
  ) {
    return null;
  }
  const intensityFactor = heartRate / lthr;
  return toResult(
    tssFromIntensity(input.durationSeconds, intensityFactor),
    intensityFactor,
  );
}

/**
 * Thresholds for one sport. The sport's own overrides win. Power thresholds
 * stay with their sport (a bike FTP is not a run FTP); heart-rate thresholds
 * fall back to another endurance group before the default.
 */
export function resolveTssThresholds(
  sport: string | null | undefined,
  overrides?: TssThresholdOverrides | null,
): TssThresholds {
  const group = getSportGroup(sport ?? null);
  const fallback = DEFAULT_TSS_THRESHOLDS[group];
  const own = overrides?.[group];
  const sharedLthr =
    positiveOrNull(overrides?.other?.lthr) ??
    positiveOrNull(overrides?.run?.lthr) ??
    positiveOrNull(overrides?.ride?.lthr) ??
    positiveOrNull(overrides?.swim?.lthr) ??
    positiveOrNull(overrides?.walk?.lthr) ??
    positiveOrNull(overrides?.strength?.lthr);
  return {
    ftpWatts: positiveOrNull(own?.ftpWatts) ?? fallback.ftpWatts,
    lthr: positiveOrNull(own?.lthr) ?? sharedLthr ?? fallback.lthr,
    thresholdPaceMps:
      positiveOrNull(own?.thresholdPaceMps) ?? fallback.thresholdPaceMps,
  };
}

export type EstimatedSessionTss = {
  /** Training load score to add to the day. */
  load: number;
  source: TssSource;
  intensityFactor: number;
};

/**
 * Pick the best TSS estimate for a session. Power wins when it was recorded.
 * Runs and swims without power use pace against threshold pace (rTSS).
 * Heart rate (hrTSS) is the fallback.
 */
export function estimateSessionTss(input: {
  sport: string | null | undefined;
  durationSeconds: number;
  /** Normalized power in watts, or average power for very short sessions. */
  powerWatts: number | null;
  /** Normalized moving pace in m/s for runs and swims. */
  paceMps: number | null;
  averageHeartRate: number | null;
  thresholds?: TssThresholdOverrides | null;
}): EstimatedSessionTss | null {
  const thresholds = resolveTssThresholds(input.sport, input.thresholds);

  const power = powerTss({
    durationSeconds: input.durationSeconds,
    normalizedPowerWatts: input.powerWatts,
    ftpWatts: thresholds.ftpWatts,
  });
  if (power) {
    return {
      load: power.tss,
      source: "power",
      intensityFactor: power.intensityFactor,
    };
  }

  if (usesPaceTss(input.sport)) {
    const pace = paceRtss({
      durationSeconds: input.durationSeconds,
      normalizedPaceMps: input.paceMps,
      thresholdPaceMps: thresholds.thresholdPaceMps,
    });
    if (pace) {
      return {
        load: pace.tss,
        source: "pace",
        intensityFactor: pace.intensityFactor,
      };
    }
  }

  const heart = hrTss({
    durationSeconds: input.durationSeconds,
    averageHeartRate: input.averageHeartRate,
    lthr: thresholds.lthr,
  });
  if (heart) {
    return {
      load: heart.tss,
      source: "heart_rate",
      intensityFactor: heart.intensityFactor,
    };
  }

  return null;
}

/** Resample nullable samples on a time axis to a one-second series. */
function toOneSecondSeries(
  values: readonly (number | null)[],
  times: readonly number[],
  options: { movingOnly?: boolean } = {},
): number[] | null {
  const count = Math.min(values.length, times.length);
  if (count === 0) return null;

  let firstValue: number | null = null;
  for (let index = 0; index < count; index += 1) {
    const value = values[index];
    if (typeof value === "number" && Number.isFinite(value)) {
      firstValue = value;
      break;
    }
  }
  if (firstValue === null) return null;

  let endSeconds = 0;
  for (let index = count - 1; index >= 0; index -= 1) {
    const time = times[index];
    if (typeof time === "number" && Number.isFinite(time) && time > 0) {
      endSeconds = Math.ceil(time);
      break;
    }
  }
  if (endSeconds <= 0) return null;
  const seconds = Math.min(endSeconds, MAX_NORMALIZED_SECONDS);

  // Each second takes the latest sample at or before it. A short gap or a
  // missing reading holds the last known value so a dropped packet is not a
  // zero effort. A longer gap (a sensor that stopped) adds no seconds, so a
  // dead sensor does not count as held effort until the end of the file.
  const series: number[] = [];
  let held = firstValue;
  let lastValidSecond = 0;
  let sampleIndex = 0;
  for (let second = 0; second < seconds; second += 1) {
    while (
      sampleIndex + 1 < count &&
      (times[sampleIndex + 1] ?? Number.POSITIVE_INFINITY) <= second
    ) {
      sampleIndex += 1;
    }
    const sampleTime = times[sampleIndex];
    const sampleValue = values[sampleIndex];
    if (
      typeof sampleTime === "number" &&
      sampleTime <= second &&
      typeof sampleValue === "number" &&
      Number.isFinite(sampleValue)
    ) {
      held = sampleValue;
      lastValidSecond = second;
    }
    if (second - lastValidSecond > MAX_GAP_HOLD_SECONDS) continue;
    if (options.movingOnly && held < MIN_MOVING_SPEED_MPS) continue;
    series.push(held);
  }
  return series.length > 0 ? series : null;
}

/**
 * Fourth-power rolling average: the mean of rolling window averages raised to
 * the fourth power, then the fourth root. Null when the series is shorter
 * than one window.
 */
function normalizedFourthPower(series: readonly number[] | null): number | null {
  if (!series || series.length < NORMALIZED_ROLLING_SECONDS) return null;
  let windowSum = 0;
  for (let index = 0; index < NORMALIZED_ROLLING_SECONDS; index += 1) {
    windowSum += series[index] ?? 0;
  }
  let fourthTotal = (windowSum / NORMALIZED_ROLLING_SECONDS) ** 4;
  let windows = 1;
  for (
    let index = NORMALIZED_ROLLING_SECONDS;
    index < series.length;
    index += 1
  ) {
    windowSum +=
      (series[index] ?? 0) -
      (series[index - NORMALIZED_ROLLING_SECONDS] ?? 0);
    const average = windowSum / NORMALIZED_ROLLING_SECONDS;
    fourthTotal += average ** 4;
    windows += 1;
  }
  return (fourthTotal / windows) ** 0.25;
}

/**
 * Normalized power (NP) from a power stream: 30-second rolling averages
 * raised to the fourth power and averaged. Null when the stream is shorter
 * than 30 seconds, so the caller can fall back to average power.
 */
export function normalizedPowerFromStreams(
  watts: readonly (number | null)[],
  times: readonly number[],
): number | null {
  const value = normalizedFourthPower(toOneSecondSeries(watts, times));
  return value === null || !Number.isFinite(value) ? null : roundTo(value, 1);
}

/**
 * Normalized moving pace (the pace behind rTSS) from a speed stream. Stopped
 * seconds are left out. Null when fewer than 30 moving seconds exist, so the
 * caller can fall back to average moving speed.
 */
export function normalizedPaceFromStreams(
  speed: readonly (number | null)[],
  times: readonly number[],
): number | null {
  const value = normalizedFourthPower(
    toOneSecondSeries(speed, times, { movingOnly: true }),
  );
  return value === null || !Number.isFinite(value) ? null : roundTo(value, 3);
}
