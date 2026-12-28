import { buildDistanceAxis } from "@/lib/activity-analysis";
import { findFastestDistanceWindow } from "@/lib/activity-analytics";
import type { ActivityStreams } from "@/lib/intervals/types";
import type { ActivityStreamPanel } from "@/lib/activity-detail";
import type { SportGroupId } from "@/lib/sports";
import {
  formatDistanceShort,
  formatDuration,
  formatPace,
  formatSpeed,
  formatSwimPace,
  formatTemperature,
  METERS_PER_MILE,
  type UnitSystem,
} from "@/lib/units";

/**
 * Stream channel helpers used by the activity charts and the classic
 * analysis blocks: optional channels (torque, CORE sensor metrics),
 * distributions, peak tables, scatter data, and raw data grids.
 *
 * Optional channels only exist when the source recorded them. Torque for a
 * ride is derived from power and cadence when the file has no torque stream;
 * the chart labels it as estimated.
 */

/** Radians per second from revolutions per minute: 2π / 60. */
const TORQUE_FACTOR = 60 / (2 * Math.PI);
const FEET_PER_METER = 3.280_839_895;

export type OptionalChannelId = "torque" | "coreTemp" | "skinTemp" | "heatStrain";

export const OPTIONAL_CHANNEL_IDS: readonly OptionalChannelId[] = [
  "torque",
  "coreTemp",
  "skinTemp",
  "heatStrain",
];

export const OPTIONAL_CHANNEL_META: Record<
  OptionalChannelId,
  { label: string; colorVar: string }
> = {
  torque: { label: "Torque", colorVar: "--chart-torque" },
  coreTemp: { label: "Core temperature", colorVar: "--chart-core" },
  skinTemp: { label: "Skin temperature", colorVar: "--chart-skin" },
  heatStrain: { label: "Heat strain index", colorVar: "--chart-strain" },
};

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

function hasValues(values: readonly (number | null)[] | undefined): boolean {
  return Boolean(values?.some((value) => finite(value) !== null));
}

/**
 * Torque in newton metres. Uses the recorded torque stream when present;
 * otherwise, for rides with power and cadence, torque = power / angular
 * velocity. Returns null when neither is available.
 */
export function resolveTorqueSeries(
  streams: ActivityStreams,
  group: SportGroupId,
): { values: (number | null)[]; estimated: boolean } | null {
  const count = streams.time.length;
  if (hasValues(streams.torque)) {
    return {
      values: (streams.torque ?? []).slice(0, count),
      estimated: false,
    };
  }
  if (group !== "ride") return null;
  if (!hasValues(streams.watts) || !hasValues(streams.cadence)) return null;
  const values: (number | null)[] = [];
  let valid = 0;
  for (let index = 0; index < count; index += 1) {
    const watts = finite(streams.watts[index]);
    const cadence = positive(streams.cadence[index]);
    if (watts !== null && watts >= 0 && cadence !== null && cadence >= 10) {
      values.push(round((watts * TORQUE_FACTOR) / cadence, 1));
      valid += 1;
    } else {
      values.push(null);
    }
  }
  return valid >= 2 ? { values, estimated: true } : null;
}

/** Channel values for any chart or classic panel channel, or null if absent. */
export function channelSeriesFor(
  streams: ActivityStreams,
  id: ActivityStreamPanel,
  group: SportGroupId,
): { values: (number | null)[]; estimated: boolean } | null {
  const count = streams.time.length;
  const slice = (values: readonly (number | null)[] | undefined) =>
    values ? values.slice(0, count) : null;
  switch (id) {
    case "power":
      return hasValues(streams.watts)
        ? { values: slice(streams.watts)!, estimated: false }
        : null;
    case "heartrate":
      return hasValues(streams.heartrate)
        ? { values: slice(streams.heartrate)!, estimated: false }
        : null;
    case "speed":
      return hasValues(streams.speed)
        ? { values: slice(streams.speed)!, estimated: false }
        : null;
    case "cadence":
      return hasValues(streams.cadence)
        ? { values: slice(streams.cadence)!, estimated: false }
        : null;
    case "elevation":
      return hasValues(streams.altitude)
        ? { values: slice(streams.altitude)!, estimated: false }
        : null;
    case "temp":
      return hasValues(streams.temp)
        ? { values: slice(streams.temp)!, estimated: false }
        : null;
    case "torque":
      return resolveTorqueSeries(streams, group);
    case "coreTemp":
      return hasValues(streams.coreTemp)
        ? { values: slice(streams.coreTemp)!, estimated: false }
        : null;
    case "skinTemp":
      return hasValues(streams.skinTemp)
        ? { values: slice(streams.skinTemp)!, estimated: false }
        : null;
    case "heatStrain":
      return hasValues(streams.heatStrain)
        ? { values: slice(streams.heatStrain)!, estimated: false }
        : null;
  }
}

/** Optional channels present (or derivable) for this activity. */
export function optionalChannelsFor(
  streams: ActivityStreams | null | undefined,
  group: SportGroupId,
): { id: OptionalChannelId; estimated: boolean }[] {
  if (!streams || streams.time.length < 2) return [];
  const found: { id: OptionalChannelId; estimated: boolean }[] = [];
  for (const id of OPTIONAL_CHANNEL_IDS) {
    const series = channelSeriesFor(streams, id, group);
    if (series) found.push({ id, estimated: series.estimated });
  }
  return found;
}

/** Which optional sensor channels this activity has no data for. */
export function missingCoreChannels(
  streams: ActivityStreams | null | undefined,
): string[] {
  if (!streams) return ["Core temperature", "Skin temperature", "Heat strain index"];
  const missing: string[] = [];
  if (!hasValues(streams.coreTemp)) missing.push("Core temperature");
  if (!hasValues(streams.skinTemp)) missing.push("Skin temperature");
  if (!hasValues(streams.heatStrain)) missing.push("Heat strain index");
  return missing;
}

/** Human value for a channel sample in the athlete's units. */
export function formatChannelValue(
  id: ActivityStreamPanel,
  value: number | null | undefined,
  group: SportGroupId,
  unitSystem: UnitSystem,
): string {
  const number = finite(value);
  if (number === null) return "—";
  switch (id) {
    case "power":
      return `${Math.round(number)} W`;
    case "heartrate":
      return `${Math.round(number)} bpm`;
    case "speed": {
      if (number <= 0) return "—";
      if (group === "run" || group === "walk") {
        return formatPace(1_000 / number, unitSystem);
      }
      if (group === "swim") return formatSwimPace(100 / number, unitSystem);
      return formatSpeed(number, unitSystem);
    }
    case "cadence":
      return group === "run" || group === "walk"
        ? `${Math.round(number * 2)} spm`
        : group === "swim"
          ? `${Math.round(number)} spm`
          : `${Math.round(number)} rpm`;
    case "elevation":
      return unitSystem === "imperial"
        ? `${Math.round(number * FEET_PER_METER)} ft`
        : `${Math.round(number)} m`;
    case "temp":
    case "coreTemp":
    case "skinTemp":
      return formatTemperature(number, unitSystem);
    case "torque":
      return `${round(number, 1)} N·m`;
    case "heatStrain":
      return `${round(number, 1)}`;
  }
}

/* -------------------------------------------------------------------------- */
/* Distributions                                                              */
/* -------------------------------------------------------------------------- */

export type ChannelDistributionBin = {
  label: string;
  lower: number;
  upper: number;
  seconds: number;
  percent: number;
};

export type ChannelDistribution = {
  id: ActivityStreamPanel;
  label: string;
  unit: string;
  totalSeconds: number;
  bins: ChannelDistributionBin[];
};

type DisplaySample = { value: number; seconds: number };

const DISTRIBUTION_BINS = 8;

function sampleDurations(times: readonly number[]): number[] {
  const result = new Array<number>(times.length).fill(0);
  for (let index = 0; index < times.length - 1; index += 1) {
    const current = finite(times[index]);
    const next = finite(times[index + 1]);
    if (current === null || next === null || next <= current) continue;
    // Long gaps are pauses between recordings, not time in the value.
    result[index] = Math.min(30, next - current);
  }
  return result;
}

function displayValue(
  id: "power" | "heartrate" | "speed" | "cadence",
  raw: number | null,
  group: SportGroupId,
  unitSystem: UnitSystem,
): number | null {
  if (raw === null) return null;
  switch (id) {
    case "power":
      return raw > 0 ? raw : null;
    case "heartrate":
      return raw > 0 ? raw : null;
    case "speed": {
      if (raw <= 0) return null;
      if (group === "run" || group === "walk") return 1_000 / raw;
      if (group === "swim") return 100 / raw;
      const factor =
        unitSystem === "imperial" ? 3.6 / 1.609_344 : 3.6;
      return raw * factor;
    }
    case "cadence": {
      if (raw <= 0) return null;
      return group === "run" || group === "walk" ? raw * 2 : raw;
    }
  }
}

function distributionFormat(
  id: "power" | "heartrate" | "speed" | "cadence",
  group: SportGroupId,
  unitSystem: UnitSystem,
): { label: string; unit: string; format: (value: number) => string } {
  if (id === "power") {
    return {
      label: "Power",
      unit: "W",
      format: (value) => `${Math.round(value)}`,
    };
  }
  if (id === "heartrate") {
    return {
      label: "Heart rate",
      unit: "bpm",
      format: (value) => `${Math.round(value)}`,
    };
  }
  if (id === "cadence") {
    const unit = group === "run" || group === "walk" ? "spm" : "rpm";
    return {
      label: "Cadence",
      unit,
      format: (value) => `${Math.round(value)}`,
    };
  }
  if (group === "run" || group === "walk") {
    return {
      label: "Pace",
      unit: unitSystem === "imperial" ? "min/mi" : "min/km",
      format: (value) => {
        const total = Math.max(0, Math.round(value));
        return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
      },
    };
  }
  if (group === "swim") {
    return {
      label: "Pace",
      unit: unitSystem === "imperial" ? "min/100yd" : "min/100m",
      format: (value) => {
        const total = Math.max(0, Math.round(value));
        return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
      },
    };
  }
  return {
    label: "Speed",
    unit: unitSystem === "imperial" ? "mph" : "km/h",
    format: (value) => value.toFixed(1),
  };
}

/**
 * Time-in-band histograms for power, heart rate, pace/speed, and cadence.
 * Each sample stands for the seconds until the next sample (capped at 30 s).
 * Channels without data are left out.
 */
export function buildChannelDistributions(
  streams: ActivityStreams | null | undefined,
  group: SportGroupId,
  unitSystem: UnitSystem,
): ChannelDistribution[] {
  if (!streams || streams.time.length < 2) return [];
  const count = streams.time.length;
  const durations = sampleDurations(streams.time);
  const ids = ["power", "heartrate", "speed", "cadence"] as const;
  const result: ChannelDistribution[] = [];

  for (const id of ids) {
    const raw =
      id === "power"
        ? streams.watts
        : id === "heartrate"
          ? streams.heartrate
          : id === "speed"
            ? streams.speed
            : streams.cadence;
    const samples: DisplaySample[] = [];
    for (let index = 0; index < Math.min(count, raw.length); index += 1) {
      const seconds = durations[index] ?? 0;
      if (!(seconds > 0)) continue;
      const value = displayValue(id, finite(raw[index]), group, unitSystem);
      if (value === null) continue;
      samples.push({ value, seconds });
    }
    if (samples.length < 3) continue;

    let min = Infinity;
    let max = -Infinity;
    let totalSeconds = 0;
    for (const sample of samples) {
      if (sample.value < min) min = sample.value;
      if (sample.value > max) max = sample.value;
      totalSeconds += sample.seconds;
    }
    if (!(max > min)) {
      min -= 0.5;
      max += 0.5;
    }
    const span = max - min;
    const binSeconds = new Array<number>(DISTRIBUTION_BINS).fill(0);
    for (const sample of samples) {
      const index = Math.min(
        DISTRIBUTION_BINS - 1,
        Math.max(0, Math.floor(((sample.value - min) / span) * DISTRIBUTION_BINS)),
      );
      binSeconds[index] = (binSeconds[index] ?? 0) + sample.seconds;
    }
    const meta = distributionFormat(id, group, unitSystem);
    const bins: ChannelDistributionBin[] = [];
    for (let index = 0; index < DISTRIBUTION_BINS; index += 1) {
      const lower = min + (span * index) / DISTRIBUTION_BINS;
      const upper = min + (span * (index + 1)) / DISTRIBUTION_BINS;
      const seconds = round(binSeconds[index] ?? 0);
      bins.push({
        label: `${meta.format(lower)}–${meta.format(upper)}`,
        lower: round(lower, 1),
        upper: round(upper, 1),
        seconds,
        percent: totalSeconds > 0 ? round((seconds / totalSeconds) * 100, 1) : 0,
      });
    }
    result.push({
      id,
      label: meta.label,
      unit: meta.unit,
      totalSeconds: round(totalSeconds),
      bins,
    });
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/* Peak table                                                                 */
/* -------------------------------------------------------------------------- */

export type PeakRowGroup = "Power" | "Heart rate" | "Pace" | "Speed";

export type PeakRow = {
  id: string;
  group: PeakRowGroup;
  label: string;
  value: string;
  detail: string | null;
};

/**
 * Highest mean value over any window of the given length, using the same
 * sample-and-hold model as the power curve. Null when the stream is shorter
 * than the window or has no usable samples.
 */
export function findBestMeanWindow(
  values: readonly (number | null)[],
  times: readonly number[],
  windowSeconds: number,
): number | null {
  if (!(windowSeconds > 0)) return null;
  const count = Math.min(values.length, times.length);
  const t: number[] = [];
  const v: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const stamp = finite(times[index]);
    const value = finite(values[index]);
    if (stamp === null || stamp < 0 || value === null) continue;
    if (t.length > 0 && stamp <= t[t.length - 1]!) continue;
    t.push(stamp);
    v.push(value);
  }
  if (t.length < 2) return null;
  const finish = t[t.length - 1]! - t[0]!;
  if (finish < windowSeconds) return null;

  const samples = t.length;
  const prefixT = new Float64Array(samples);
  const prefixE = new Float64Array(samples);
  for (let index = 1; index < samples; index += 1) {
    const dt = t[index]! - t[index - 1]!;
    prefixT[index] = prefixT[index - 1]! + dt;
    prefixE[index] = prefixE[index - 1]! + v[index - 1]! * dt;
  }
  let j = 0;
  let best = -Infinity;
  for (let i = 0; i < samples - 1; i += 1) {
    const start = prefixT[i]!;
    if (start + windowSeconds > finish + 1e-9) break;
    const target = start + windowSeconds;
    if (j < i) j = i;
    while (j < samples - 1 && prefixT[j + 1]! <= target) j += 1;
    let energy = prefixE[j]! - prefixE[i]!;
    if (j < samples - 1) energy += v[j]! * (target - prefixT[j]!);
    const average = energy / windowSeconds;
    if (average > best) best = average;
  }
  return Number.isFinite(best) ? best : null;
}

function peakDistanceTargets(group: SportGroupId, unitSystem: UnitSystem): number[] {
  const km = 1_000;
  const mi = METERS_PER_MILE;
  if (group === "swim") return [100, 400, 1_500];
  if (group === "ride") {
    return unitSystem === "imperial" ? [5 * mi, 10 * mi, 25 * mi] : [5 * km, 20 * km, 40 * km];
  }
  if (group === "run" || group === "walk") {
    return unitSystem === "imperial" ? [mi, 5 * mi, 10 * mi] : [km, 5 * km, 10 * km];
  }
  return unitSystem === "imperial" ? [mi, 5 * mi] : [km, 5 * km];
}

/** Peak power, heart rate, and pace/speed rows for the activity. */
export function buildPeakRows(
  streams: ActivityStreams | null | undefined,
  group: SportGroupId,
  unitSystem: UnitSystem,
  weightKg: number | null = null,
): PeakRow[] {
  if (!streams || streams.time.length < 2) return [];
  const rows: PeakRow[] = [];

  if (hasValues(streams.watts)) {
    const windows: { seconds: number; label: string }[] = [
      { seconds: 5, label: "5 sec" },
      { seconds: 60, label: "1 min" },
      { seconds: 300, label: "5 min" },
      { seconds: 1_200, label: "20 min" },
    ];
    for (const window of windows) {
      const average = findBestMeanWindow(
        streams.watts,
        streams.time,
        window.seconds,
      );
      if (average === null || average <= 0) continue;
      rows.push({
        id: `power-${window.seconds}`,
        group: "Power",
        label: window.label,
        value: `${Math.round(average)} W`,
        detail:
          weightKg !== null && weightKg > 0
            ? `${(average / weightKg).toFixed(1)} W/kg`
            : null,
      });
    }
  }

  if (hasValues(streams.heartrate)) {
    const windows: { seconds: number; label: string }[] = [
      { seconds: 60, label: "1 min" },
      { seconds: 300, label: "5 min" },
      { seconds: 1_200, label: "20 min" },
    ];
    for (const window of windows) {
      const average = findBestMeanWindow(
        streams.heartrate,
        streams.time,
        window.seconds,
      );
      if (average === null || average <= 0) continue;
      rows.push({
        id: `hr-${window.seconds}`,
        group: "Heart rate",
        label: window.label,
        value: `${Math.round(average)} bpm`,
        detail: null,
      });
    }
  }

  const axis = buildDistanceAxis(streams);
  const totalDistance = axis ? (axis[axis.length - 1] ?? 0) : 0;
  if (totalDistance > 0) {
    const paceGroup = group === "run" || group === "walk" || group === "swim";
    for (const target of peakDistanceTargets(group, unitSystem)) {
      if (target > totalDistance + 1) continue;
      const seconds = findFastestDistanceWindow(streams, target);
      if (seconds === null || seconds <= 0) continue;
      const label =
        group === "swim"
          ? `${Math.round(target)} m`
          : formatDistanceShort(target, unitSystem);
      const detail =
        group === "swim"
          ? formatSwimPace((seconds / target) * 100, unitSystem)
          : group === "run" || group === "walk"
            ? formatPace((seconds / target) * 1_000, unitSystem)
            : formatSpeed(target / seconds, unitSystem);
      rows.push({
        id: `distance-${Math.round(target)}`,
        group: paceGroup ? "Pace" : "Speed",
        label: `Fastest ${label}`,
        value: formatDuration(seconds),
        detail,
      });
    }
  }

  return rows;
}

/* -------------------------------------------------------------------------- */
/* Scatter graphs                                                             */
/* -------------------------------------------------------------------------- */

export type ScatterChannelId =
  | "power"
  | "heartrate"
  | "speed"
  | "cadence"
  | "elevation"
  | "temp"
  | "torque"
  | "coreTemp"
  | "skinTemp"
  | "heatStrain";

export type ScatterPair = {
  id: string;
  label: string;
  x: ScatterChannelId;
  y: ScatterChannelId;
};

export const SCATTER_PAIRS: readonly ScatterPair[] = [
  { id: "power-hr", label: "Power and heart rate", x: "power", y: "heartrate" },
  { id: "pace-hr", label: "Pace and heart rate", x: "speed", y: "heartrate" },
  { id: "power-cadence", label: "Power and cadence", x: "power", y: "cadence" },
  { id: "elevation-hr", label: "Elevation and heart rate", x: "elevation", y: "heartrate" },
  { id: "core-hr", label: "Core temperature and heart rate", x: "coreTemp", y: "heartrate" },
  { id: "core-power", label: "Core temperature and power", x: "coreTemp", y: "power" },
  { id: "core-strain", label: "Core temperature and heat strain", x: "coreTemp", y: "heatStrain" },
  { id: "torque-cadence", label: "Torque and cadence", x: "torque", y: "cadence" },
];

export type ScatterPoint = { x: number; y: number };

export type ScatterSeries = {
  pair: ScatterPair;
  xLabel: string;
  yLabel: string;
  xUnit: string;
  yUnit: string;
  points: ScatterPoint[];
};

const SCATTER_CHANNEL_LABEL: Record<
  ScatterChannelId,
  { label: string; source: ActivityStreamPanel }
> = {
  power: { label: "Power", source: "power" },
  heartrate: { label: "Heart rate", source: "heartrate" },
  speed: { label: "Pace", source: "speed" },
  cadence: { label: "Cadence", source: "cadence" },
  elevation: { label: "Elevation", source: "elevation" },
  temp: { label: "Temperature", source: "temp" },
  torque: { label: "Torque", source: "torque" },
  coreTemp: { label: "Core temperature", source: "coreTemp" },
  skinTemp: { label: "Skin temperature", source: "skinTemp" },
  heatStrain: { label: "Heat strain index", source: "heatStrain" },
};

type ScatterDisplay = {
  label: string;
  unit: string;
  convert: (raw: number) => number;
};

function scatterDisplay(
  channel: ScatterChannelId,
  group: SportGroupId,
  unitSystem: UnitSystem,
): ScatterDisplay {
  const imperial = unitSystem === "imperial";
  switch (channel) {
    case "power":
      return { label: "Power", unit: "W", convert: (raw) => raw };
    case "heartrate":
      return { label: "Heart rate", unit: "bpm", convert: (raw) => raw };
    case "speed":
      if (group === "run" || group === "walk") {
        return {
          label: "Pace",
          unit: imperial ? "min/mi" : "min/km",
          convert: (raw) => (raw > 0 ? 1_000 / raw : Number.NaN),
        };
      }
      if (group === "swim") {
        return {
          label: "Pace",
          unit: imperial ? "min/100yd" : "min/100m",
          convert: (raw) => (raw > 0 ? 100 / raw : Number.NaN),
        };
      }
      return {
        label: "Speed",
        unit: imperial ? "mph" : "km/h",
        convert: (raw) => (imperial ? raw * 2.236_936 : raw * 3.6),
      };
    case "cadence":
      return group === "run" || group === "walk"
        ? { label: "Cadence", unit: "spm", convert: (raw) => raw * 2 }
        : { label: "Cadence", unit: "rpm", convert: (raw) => raw };
    case "elevation":
      return {
        label: "Elevation",
        unit: imperial ? "ft" : "m",
        convert: (raw) => (imperial ? raw * FEET_PER_METER : raw),
      };
    case "temp":
    case "coreTemp":
    case "skinTemp": {
      const label =
        channel === "coreTemp"
          ? "Core temperature"
          : channel === "skinTemp"
            ? "Skin temperature"
            : "Temperature";
      return {
        label,
        unit: imperial ? "°F" : "°C",
        convert: (raw) => (imperial ? raw * 1.8 + 32 : raw),
      };
    }
    case "torque":
      return { label: "Torque", unit: "N·m", convert: (raw) => raw };
    case "heatStrain":
      return { label: "Heat strain index", unit: "", convert: (raw) => raw };
  }
}

function scatterRawSeries(
  streams: ActivityStreams,
  channel: ScatterChannelId,
  group: SportGroupId,
): (number | null)[] | null {
  const source = SCATTER_CHANNEL_LABEL[channel].source;
  const series = channelSeriesFor(streams, source, group);
  return series ? series.values : null;
}

export function availableScatterPairs(
  streams: ActivityStreams | null | undefined,
  group: SportGroupId,
): ScatterPair[] {
  if (!streams || streams.time.length < 2) return [];
  return SCATTER_PAIRS.filter((pair) => {
    const x = scatterRawSeries(streams, pair.x, group);
    const y = scatterRawSeries(streams, pair.y, group);
    return Boolean(x && y && hasValues(x) && hasValues(y));
  });
}

/** Sampled x/y pairs for a scatter graph. One point per recorded sample. */
export function buildScatterSeries(
  streams: ActivityStreams | null | undefined,
  pair: ScatterPair,
  group: SportGroupId,
  unitSystem: UnitSystem,
  maxPoints = 300,
): ScatterSeries | null {
  if (!streams || streams.time.length < 2) return null;
  const xRaw = scatterRawSeries(streams, pair.x, group);
  const yRaw = scatterRawSeries(streams, pair.y, group);
  if (!xRaw || !yRaw) return null;
  const xDisplay = scatterDisplay(pair.x, group, unitSystem);
  const yDisplay = scatterDisplay(pair.y, group, unitSystem);
  const count = Math.min(xRaw.length, yRaw.length);
  const all: ScatterPoint[] = [];
  for (let index = 0; index < count; index += 1) {
    const rawX = finite(xRaw[index]);
    const rawY = finite(yRaw[index]);
    if (rawX === null || rawY === null) continue;
    const x = xDisplay.convert(rawX);
    const y = yDisplay.convert(rawY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    all.push({ x: round(x, pair.x === "speed" ? 1 : 1), y: round(y, 1) });
  }
  if (all.length < 5) return null;
  const stride = Math.max(1, Math.ceil(all.length / Math.max(20, maxPoints)));
  const points: ScatterPoint[] = [];
  for (let index = 0; index < all.length; index += stride) {
    points.push(all[index]!);
  }
  return {
    pair,
    xLabel: xDisplay.label,
    yLabel: yDisplay.label,
    xUnit: xDisplay.unit,
    yUnit: yDisplay.unit,
    points,
  };
}

/** Clock formatting for pace values (seconds per unit), else one decimal. */
export function formatPaceLikeValue(value: number): string {
  const total = Math.max(0, Math.round(value));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/* -------------------------------------------------------------------------- */
/* Raw data grid                                                              */
/* -------------------------------------------------------------------------- */

export type RawGridColumn = { id: string; label: string };

export type RawGridRow = {
  index: number;
  time: string;
  cells: string[];
};

export type RawGrid = {
  columns: RawGridColumn[];
  rows: RawGridRow[];
  total: number;
  hasMore: boolean;
};

/** Page of raw sample rows with every recorded channel, for the data grid. */
export function buildRawGrid(
  streams: ActivityStreams | null | undefined,
  group: SportGroupId,
  unitSystem: UnitSystem,
  offset = 0,
  limit = 60,
): RawGrid {
  if (!streams || streams.time.length < 2) {
    return { columns: [], rows: [], total: 0, hasMore: false };
  }
  const total = streams.time.length;
  const speedLabel =
    group === "run" || group === "walk" || group === "swim" ? "Pace" : "Speed";
  const columns: { id: ActivityStreamPanel | "time"; label: string }[] = [
    { id: "time", label: "Time" },
  ];
  const candidates: { id: ActivityStreamPanel; label: string }[] = [
    { id: "power", label: "Power" },
    { id: "heartrate", label: "HR" },
    { id: "speed", label: speedLabel },
    { id: "cadence", label: "Cadence" },
    { id: "elevation", label: "Elev" },
    { id: "temp", label: "Temp" },
    { id: "torque", label: "Torque" },
    { id: "coreTemp", label: "Core" },
    { id: "skinTemp", label: "Skin" },
    { id: "heatStrain", label: "HSI" },
  ];
  const series = new Map<ActivityStreamPanel, (number | null)[]>();
  for (const candidate of candidates) {
    const resolved = channelSeriesFor(streams, candidate.id, group);
    if (!resolved || !hasValues(resolved.values)) continue;
    series.set(candidate.id, resolved.values);
    columns.push(candidate);
  }
  const start = Math.max(0, Math.min(total, Math.floor(offset)));
  const end = Math.max(start, Math.min(total, start + Math.max(1, Math.floor(limit))));
  const rows: RawGridRow[] = [];
  for (let index = start; index < end; index += 1) {
    const cells: string[] = [];
    for (const column of columns) {
      if (column.id === "time") continue;
      const values = series.get(column.id);
      cells.push(
        formatChannelValue(column.id, values?.[index] ?? null, group, unitSystem),
      );
    }
    rows.push({
      index,
      time: formatDuration(streams.time[index] ?? 0),
      cells,
    });
  }
  return {
    columns: columns.map((column) => ({ id: column.id, label: column.label })),
    rows,
    total,
    hasMore: end < total,
  };
}
