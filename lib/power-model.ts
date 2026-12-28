import { computePowerCurvePoints, POWER_CURVE_SECONDS } from "@/lib/curves";
import type { ActivityStreams, CurvePoint } from "@/lib/intervals/types";

/**
 * Power-duration model, peak power comparison, and the anaerobic battery.
 *
 * mFTP, FRC, Pmax, and TTE come from a two-point critical power model fitted
 * to the best 5-minute and 20-minute power on the curve:
 *   CP = (P20 × 1200 − P5 × 300) / 900,  W' = (P5 − CP) × 300.
 * mFTP is the modeled critical power, FRC is W' in kilojoules, Pmax is the
 * shortest all-out power on the curve, and TTE is the duration where the
 * curve settles to about FTP.
 *
 * dFRC (dynamic functional reserve capacity) tracks the anaerobic battery
 * through a workout: power above CP drains it, power below CP recharges it.
 */

export type PowerModel = {
  /** Modeled functional threshold power, in watts. */
  mFtpWatts: number;
  /** Anaerobic work capacity above CP (FRC), in kilojoules. */
  frcKj: number;
  /** Maximal instantaneous power, in watts. */
  pmaxWatts: number;
  /** Time to exhaustion at about FTP, in seconds. */
  tteSeconds: number;
  /** Critical power used by the dFRC model, in watts. */
  cpWatts: number;
  /** W' in joules (frcKj × 1000). */
  wPrimeJoules: number;
  method: "two-point" | "ftp-fallback";
};

export const POWER_MODEL_HELP: Record<
  "mFtp" | "frc" | "pmax" | "tte" | "dfrc",
  string
> = {
  mFtp: "Modeled FTP: the power you should be able to hold for about an hour. It comes from your best 5-minute and 20-minute efforts on the curve.",
  frc: "Functional reserve capacity: the work above FTP that you can do before you are exhausted, like a battery. It sets how far your anaerobic battery drains.",
  pmax: "Peak power: the most power you can produce in a short sprint, usually over one to three seconds.",
  tte: "Time to exhaustion: how long the curve stays near FTP before it flattens. A longer TTE means better endurance at threshold.",
  dfrc: "Anaerobic battery (dFRC): the share of your reserve capacity left during the workout. Hard efforts above FTP drain it. Easy pedaling or running below FTP recharges it.",
};

/** Below this share of FTP the model counts the curve as flat (TTE reached). */
export const TTE_FLAT_FRACTION = 1.02;
/** Recovery rate for the dFRC battery while power is below CP. */
export const DFRC_RECOVERY_EFFICIENCY = 0.5;

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function positive(value: number | null | undefined): number | null {
  const number = finite(value);
  return number !== null && number > 0 ? number : null;
}

function round(value: number, digits = 0): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Curve points sorted by duration with positive values. */
export function cleanPowerCurve(points: readonly CurvePoint[]): CurvePoint[] {
  return points
    .filter((point) => positive(point.x) !== null && positive(point.y) !== null)
    .map((point) => ({ ...point, x: point.x, y: point.y }))
    .sort((a, b) => a.x - b.x);
}

/**
 * Power at a duration. Exact points win; between points the value is
 * interpolated linearly in log-duration, which matches how power curves
 * decay. Falls back to the nearest endpoint when the duration sits within
 * 25% of the curve's range.
 */
export function powerAtDuration(
  curve: readonly CurvePoint[],
  seconds: number,
): number | null {
  const target = positive(seconds);
  if (target === null) return null;
  const points = cleanPowerCurve(curve);
  if (points.length === 0) return null;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (target <= first.x) {
    return target >= first.x * 0.75 ? first.y : null;
  }
  if (target >= last.x) {
    return target <= last.x * 1.25 ? last.y : null;
  }
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]!;
    if (Math.abs(point.x - target) < 1e-6) return point.y;
    const next = points[index + 1];
    if (!next || next.x < target) continue;
    const logX0 = Math.log(point.x);
    const logX1 = Math.log(next.x);
    const fraction =
      logX1 > logX0 ? (Math.log(target) - logX0) / (logX1 - logX0) : 0;
    return point.y + (next.y - point.y) * fraction;
  }
  return null;
}

/** Power at the nearest sampled duration, used by Pmax so it stays real data. */
function shortestPower(
  curve: readonly CurvePoint[],
  maxSeconds: number,
): number | null {
  for (const point of curve) {
    if (point.x <= maxSeconds) return point.y;
  }
  return null;
}

/**
 * Fit the power model to a best-effort power curve (for example the 90-day
 * mean maximal power curve or the athlete's all-time curve). Returns null
 * when the curve cannot support a model and no FTP is given.
 */
export function fitPowerModel(
  curve: readonly CurvePoint[],
  options: { ftpWatts?: number | null; ftpSource?: "intervals" | "settings" } = {},
): PowerModel | null {
  const points = cleanPowerCurve(curve);
  const givenFtp = positive(options.ftpWatts);
  if (points.length === 0 && givenFtp === null) return null;

  const p5 = powerAtDuration(points, 300);
  const p20 = powerAtDuration(points, 1_200);
  let cpWatts: number | null = null;
  let wPrimeJoules: number | null = null;
  let method: PowerModel["method"] = "two-point";

  if (p5 !== null && p20 !== null && p5 > p20) {
    const cp = (p20 * 1_200 - p5 * 300) / 900;
    const wPrime = (p5 - cp) * 300;
    if (cp > 0 && wPrime > 0) {
      cpWatts = cp;
      wPrimeJoules = wPrime;
    }
  }

  if (cpWatts === null || wPrimeJoules === null) {
    // Fallback: use the athlete's FTP (or 95% of 20-minute power) as CP and
    // size the reserve from the 5-minute effort when the curve has one.
    const fallbackCp = givenFtp ?? (p20 !== null ? p20 * 0.95 : null);
    if (fallbackCp === null) return null;
    // A curve-derived fallback needs a curve; a given FTP can stand alone.
    if (givenFtp === null && points.length < 2) return null;
    method = "ftp-fallback";
    cpWatts = fallbackCp;
    wPrimeJoules =
      p5 !== null && p5 > fallbackCp
        ? (p5 - fallbackCp) * 300
        : Math.max(3_000, fallbackCp * 75);
  }

  const mFtpWatts = Math.round(cpWatts);
  const wPrime = Math.round(wPrimeJoules);
  const frcKj = round(wPrime / 1_000, 1);

  // Pmax: the athlete's shortest all-out effort on the curve. The 1-2 s
  // points are not always recorded, so up to 10 s is accepted and scaled
  // toward a true sprint peak when the shortest point is longer than 5 s.
  const sprintPower = shortestPower(points, 10);
  const firstPoint = points[0] ?? null;
  let pmaxWatts: number;
  if (sprintPower !== null) {
    const sprintSeconds = firstPoint && firstPoint.x <= 10 ? firstPoint.x : 5;
    const boost = sprintSeconds > 5 ? 1.08 : 1;
    pmaxWatts = Math.round(Math.max(sprintPower * boost, mFtpWatts * 1.2));
  } else {
    pmaxWatts = Math.round(mFtpWatts * 1.8);
  }

  // TTE: longest sampled duration where the curve still holds about FTP.
  let curveTte = 0;
  for (const point of points) {
    if (point.x >= 60 && point.y >= mFtpWatts * TTE_FLAT_FRACTION) {
      curveTte = Math.max(curveTte, point.x);
    }
  }
  const modeledTte = wPrime / (Math.max(1, cpWatts) * (TTE_FLAT_FRACTION - 1));
  const tteSeconds = Math.round(
    Math.min(7_200, Math.max(600, curveTte, modeledTte)),
  );

  return {
    mFtpWatts,
    frcKj,
    pmaxWatts,
    tteSeconds,
    cpWatts: mFtpWatts,
    wPrimeJoules: wPrime,
    method,
  };
}

/** Modeled mean power at a duration: P(t) = CP + W' / t. */
export function modeledPowerAt(model: PowerModel, seconds: number): number | null {
  const target = positive(seconds);
  if (target === null) return null;
  return model.cpWatts + model.wPrimeJoules / target;
}

/** Modeled curve points on the standard power durations for charting. */
export function buildModeledCurve(
  model: PowerModel,
  maxSeconds: number,
  durations: readonly number[] = POWER_CURVE_SECONDS,
): CurvePoint[] {
  const limit = positive(maxSeconds);
  if (limit === null) return [];
  const points: CurvePoint[] = [];
  for (const duration of durations) {
    if (duration > limit) break;
    const value = modeledPowerAt(model, duration);
    if (value !== null) {
      points.push({ x: duration, y: Math.round(value), activityId: null });
    }
  }
  return points;
}

/** Best-effort power curve for one activity's streams. */
export function singleWorkoutPowerCurve(
  streams: ActivityStreams | null | undefined,
): CurvePoint[] {
  if (!streams || streams.time.length < 2) return [];
  return computePowerCurvePoints(streams.time, streams.watts, null);
}

/** Plain-language description of TTE in minutes, such as "56 min". */
export function formatTte(tteSeconds: number): string {
  const minutes = Math.max(1, Math.round(tteSeconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`;
}

/* -------------------------------------------------------------------------- */
/* Anaerobic battery (dFRC)                                                   */
/* -------------------------------------------------------------------------- */

export type DfrcPoint = {
  timeSeconds: number;
  dfrcKj: number;
  percent: number;
};

export type DfrcResult = {
  points: DfrcPoint[];
  frcKj: number;
  minKj: number;
  minPercent: number;
  minTimeSeconds: number;
  endKj: number;
  endPercent: number;
  /** Total energy spent above CP during the workout, in kilojoules. */
  expendedKj: number;
};

/**
 * Simulate the anaerobic battery through a power stream. Power above CP
 * drains the reserve at (P − CP); power below CP recharges it at
 * (CP − P) × recovery efficiency. The reserve stays between 0 and FRC.
 * Missing power samples hold the previous battery level.
 */
export function estimateDfrc(
  streams: ActivityStreams | null | undefined,
  input: { cpWatts: number; frcJoules: number; recoveryEfficiency?: number },
): DfrcResult | null {
  if (!streams || streams.time.length < 2) return null;
  if (!streams.watts.some((value) => finite(value) !== null)) return null;
  const cp = positive(input.cpWatts);
  const frc = positive(input.frcJoules);
  if (cp === null || frc === null) return null;
  const efficiency = Math.max(
    0,
    Math.min(1, input.recoveryEfficiency ?? DFRC_RECOVERY_EFFICIENCY),
  );
  const count = Math.min(streams.time.length, streams.watts.length);
  const raw: { time: number; balance: number; expended: number }[] = [];
  let balance = frc;
  let expended = 0;
  let lastTime: number | null = null;
  let lastPower: number | null = null;

  for (let index = 0; index < count; index += 1) {
    const time = finite(streams.time[index]);
    if (time === null || time < 0) continue;
    if (lastTime !== null && time <= lastTime) continue;
    const power = finite(streams.watts[index]);
    if (power !== null) lastPower = power;
    if (lastTime === null) {
      lastTime = time;
      raw.push({ time, balance, expended });
      continue;
    }
    const dt = Math.min(120, time - lastTime);
    const usePower = lastPower ?? 0;
    if (dt > 0) {
      if (usePower > cp) {
        const drain = (usePower - cp) * dt;
        expended += drain;
        balance = Math.max(0, balance - drain);
      } else {
        const recharge = (cp - usePower) * dt * efficiency;
        balance = Math.min(frc, balance + recharge);
      }
    }
    lastTime = time;
    raw.push({ time, balance, expended });
  }
  if (raw.length < 2) return null;
  // Keep the minimum sample even when downsampling for the chart.
  let minIndex = 0;
  for (let index = 1; index < raw.length; index += 1) {
    if (raw[index]!.balance < raw[minIndex]!.balance) minIndex = index;
  }
  const maxPoints = 600;
  const points: DfrcPoint[] = [];
  const toPoint = (sample: { time: number; balance: number }): DfrcPoint => ({
    timeSeconds: Math.round(sample.time),
    dfrcKj: round(sample.balance / 1_000, 2),
    percent: round((sample.balance / frc) * 100, 1),
  });
  if (raw.length <= maxPoints) {
    for (const sample of raw) points.push(toPoint(sample));
  } else {
    const stride = Math.ceil(raw.length / maxPoints);
    for (let index = 0; index < raw.length; index += stride) {
      points.push(toPoint(raw[index]!));
    }
    if (points[points.length - 1]?.timeSeconds !== Math.round(raw[raw.length - 1]!.time)) {
      points.push(toPoint(raw[raw.length - 1]!));
    }
    const minPoint = toPoint(raw[minIndex]!);
    if (!points.some((point) => point.timeSeconds === minPoint.timeSeconds)) {
      points.push(minPoint);
      points.sort((a, b) => a.timeSeconds - b.timeSeconds);
    }
  }
  const minimum = raw[minIndex]!;
  const last = raw[raw.length - 1]!;
  return {
    points,
    frcKj: round(frc / 1_000, 1),
    minKj: round(minimum.balance / 1_000, 2),
    minPercent: round((minimum.balance / frc) * 100, 1),
    minTimeSeconds: Math.round(minimum.time),
    endKj: round(last.balance / 1_000, 2),
    endPercent: round((last.balance / frc) * 100, 1),
    expendedKj: round(expended / 1_000, 1),
  };
}

/** Battery level at a chosen elapsed time, for a cursor readout. */
export function dfrcAtTime(
  result: DfrcResult | null,
  timeSeconds: number,
): DfrcPoint | null {
  if (!result || result.points.length === 0) return null;
  let best: DfrcPoint | null = null;
  for (const point of result.points) {
    if (point.timeSeconds > timeSeconds) break;
    best = point;
  }
  return best;
}
