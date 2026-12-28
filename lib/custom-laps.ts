import { z } from "zod";
import { resolveIntervalRange } from "@/lib/activity-analysis";
import type { Climb } from "@/lib/climb-score";
import type { ActivityInterval, ActivityStreams } from "@/lib/intervals/types";
import type { SportGroupId } from "@/lib/sports";
import {
  formatDistanceShort,
  formatDuration,
  type UnitSystem,
} from "@/lib/units";

/**
 * Custom laps, accepted auto-detected segments, and lap comparison.
 *
 * Auto intervals and climbs are detected from the streams on every open. The
 * athlete accepts or removes each detected segment and can add custom laps by
 * time range; those choices stay in this browser only, per activity.
 */

export const ACTIVITY_LAPS_STORAGE_KEY = "splitline:activity-laps:v1";
export const ACTIVITY_LAPS_CHANGE_EVENT = "splitline:activity-laps-changed";
export const MAX_CUSTOM_LAPS = 30;
export const MAX_TRACKED_SEGMENTS = 120;

export type LapRange = { startIndex: number; endIndex: number };

export type CustomLap = LapRange & { id: string; label: string };

export type ActivityLapsState = {
  /** Detected segment ids the athlete accepted. */
  accepted: string[];
  /** Detected segment ids the athlete removed. */
  removed: string[];
  custom: CustomLap[];
};

export type DetectedSegment = LapRange & {
  id: string;
  kind: "interval" | "climb";
  label: string;
  startTimeSeconds: number | null;
  endTimeSeconds: number | null;
  durationSeconds: number | null;
  distanceMeters: number | null;
  averageWatts: number | null;
  averageHeartRate: number | null;
  elevationGainMeters: number | null;
  averageGradientPercent: number | null;
};

export type DetectedSegments = {
  /** Work intervals and notable climbs, in time order. */
  segments: DetectedSegment[];
  /** Climb or interval count that was left out as not notable. */
  skipped: number;
};

const customLapSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/),
    label: z.string().trim().min(1).max(40),
    startIndex: z.number().int().min(0),
    endIndex: z.number().int().min(0),
  })
  .strict();

const segmentIdsSchema = z
  .array(z.string().min(1).max(80))
  .max(MAX_TRACKED_SEGMENTS)
  .transform((items) => [...new Set(items)]);

export const activityLapsStateSchema = z
  .object({
    accepted: segmentIdsSchema.default([]),
    removed: segmentIdsSchema.default([]),
    custom: z.array(customLapSchema).max(MAX_CUSTOM_LAPS).default([]),
  })
  .strict();

export function createEmptyLapsState(): ActivityLapsState {
  return { accepted: [], removed: [], custom: [] };
}

function cleanCustomLaps(laps: readonly CustomLap[]): CustomLap[] {
  const seen = new Set<string>();
  const result: CustomLap[] = [];
  for (const lap of laps) {
    if (seen.has(lap.id)) continue;
    if (lap.endIndex <= lap.startIndex) continue;
    seen.add(lap.id);
    result.push(lap);
    if (result.length >= MAX_CUSTOM_LAPS) break;
  }
  return result;
}

const storeSchema = z.record(
  z.string().min(1).max(120),
  z.unknown(),
);

/** Parse the per-activity laps store. Bad entries fall back to empty. */
export function parseActivityLapsStore(
  raw: string | null,
): Record<string, ActivityLapsState> {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  const top = storeSchema.safeParse(parsed);
  if (!top.success) return {};
  const result: Record<string, ActivityLapsState> = {};
  let count = 0;
  for (const [activityId, value] of Object.entries(top.data)) {
    if (count >= 200) break;
    const entry = activityLapsStateSchema.safeParse(value);
    if (!entry.success) continue;
    const custom = cleanCustomLaps(entry.data.custom);
    if (
      entry.data.accepted.length === 0 &&
      entry.data.removed.length === 0 &&
      custom.length === 0
    ) {
      continue;
    }
    result[activityId] = {
      accepted: entry.data.accepted,
      removed: entry.data.removed,
      custom,
    };
    count += 1;
  }
  return result;
}

export function serializeActivityLapsStore(
  store: Record<string, ActivityLapsState>,
): string {
  const cleaned: Record<string, ActivityLapsState> = {};
  for (const [activityId, state] of Object.entries(store)) {
    const custom = cleanCustomLaps(state.custom);
    if (
      state.accepted.length === 0 &&
      state.removed.length === 0 &&
      custom.length === 0
    ) {
      continue;
    }
    cleaned[activityId] = {
      accepted: [...new Set(state.accepted)].slice(0, MAX_TRACKED_SEGMENTS),
      removed: [...new Set(state.removed)].slice(0, MAX_TRACKED_SEGMENTS),
      custom,
    };
  }
  return JSON.stringify(cleaned);
}

export function createCustomLapId(existing: readonly string[]): string {
  const taken = new Set(existing);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const id = `lap-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    if (!taken.has(id)) return id;
  }
  return `lap-${Date.now().toString(36)}`;
}

/* -------------------------------------------------------------------------- */
/* Detected segments                                                          */
/* -------------------------------------------------------------------------- */

function roundOrNull(value: number | null, digits = 0): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * Hard work segments (from auto interval detection where the label is
 * "Workout") and climbs that meet the scoring threshold. Groups that repeat
 * on the same stream range are kept once.
 */
export function buildDetectedSegments(
  autoIntervals: readonly ActivityInterval[],
  climbs: readonly Climb[],
  streams: ActivityStreams | null | undefined,
): DetectedSegments {
  if (!streams) return { segments: [], skipped: 0 };
  const segments: DetectedSegment[] = [];
  const seenRanges = new Set<string>();
  let skipped = 0;

  autoIntervals.forEach((interval, index) => {
    const label = interval.label?.trim() || "Workout";
    if (label !== "Workout") {
      skipped += 1;
      return;
    }
    const range = resolveIntervalRange(interval, streams);
    if (!range || range[1] <= range[0]) return;
    const key = `${range[0]}-${range[1]}`;
    if (seenRanges.has(key)) return;
    seenRanges.add(key);
    segments.push({
      id: interval.id ?? `auto-${index + 1}`,
      kind: "interval",
      label: "Work interval",
      startIndex: range[0],
      endIndex: range[1],
      startTimeSeconds: interval.startTimeSeconds,
      endTimeSeconds: interval.endTimeSeconds,
      durationSeconds:
        interval.movingTimeSeconds ?? interval.elapsedTimeSeconds ?? null,
      distanceMeters: interval.distanceMeters,
      averageWatts: interval.averageWatts,
      averageHeartRate: interval.averageHeartRate,
      elevationGainMeters: null,
      averageGradientPercent: null,
    });
  });

  let climbNumber = 0;
  for (const climb of climbs) {
    if (!climb.countsForScore) {
      skipped += 1;
      continue;
    }
    const startIndex = Math.max(0, Math.min(streams.time.length - 1, climb.startIndex));
    const endIndex = Math.max(0, Math.min(streams.time.length - 1, climb.endIndex));
    if (endIndex <= startIndex) continue;
    const key = `${startIndex}-${endIndex}`;
    if (seenRanges.has(key)) continue;
    seenRanges.add(key);
    climbNumber += 1;
    segments.push({
      id: `climb-${startIndex}-${endIndex}`,
      kind: "climb",
      label: `Climb ${climbNumber}`,
      startIndex,
      endIndex,
      startTimeSeconds: climb.startTimeSeconds,
      endTimeSeconds: climb.endTimeSeconds,
      durationSeconds: climb.durationSeconds,
      distanceMeters: roundOrNull(climb.distanceMeters, 1),
      averageWatts: null,
      averageHeartRate: null,
      elevationGainMeters: roundOrNull(climb.elevationGainMeters, 1),
      averageGradientPercent: roundOrNull(climb.averageGradientPercent, 1),
    });
  }

  // Number work intervals and climbs in time order, not detection order.
  const sorted = segments.sort(
    (a, b) => a.startIndex - b.startIndex || a.endIndex - b.endIndex,
  );
  let workCount = 0;
  let orderedClimbs = 0;
  for (const segment of sorted) {
    if (segment.kind === "interval") {
      workCount += 1;
      segment.label = `Work interval ${workCount}`;
    } else {
      orderedClimbs += 1;
      segment.label = `Climb ${orderedClimbs}`;
    }
  }
  return {
    segments: sorted,
    skipped,
  };
}

/* -------------------------------------------------------------------------- */
/* State changes                                                              */
/* -------------------------------------------------------------------------- */

export function acceptDetectedSegment(
  state: ActivityLapsState,
  id: string,
): ActivityLapsState {
  return {
    ...state,
    accepted: [...new Set([...state.accepted, id])].slice(0, MAX_TRACKED_SEGMENTS),
    removed: state.removed.filter((item) => item !== id),
  };
}

export function removeDetectedSegment(
  state: ActivityLapsState,
  id: string,
): ActivityLapsState {
  return {
    ...state,
    removed: [...new Set([...state.removed, id])].slice(0, MAX_TRACKED_SEGMENTS),
    accepted: state.accepted.filter((item) => item !== id),
  };
}

export function restoreDetectedSegments(state: ActivityLapsState): ActivityLapsState {
  return { ...state, removed: [] };
}

export function addCustomLap(
  state: ActivityLapsState,
  lap: CustomLap,
): ActivityLapsState {
  if (state.custom.length >= MAX_CUSTOM_LAPS) return state;
  const clipped: CustomLap = {
    ...lap,
    label: lap.label.trim().slice(0, 40) || `Lap ${state.custom.length + 1}`,
  };
  const parsed = customLapSchema.safeParse(clipped);
  if (!parsed.success || parsed.data.endIndex <= parsed.data.startIndex) {
    return state;
  }
  if (state.custom.some((item) => item.id === parsed.data.id)) return state;
  return { ...state, custom: [...state.custom, parsed.data] };
}

export function removeCustomLap(
  state: ActivityLapsState,
  id: string,
): ActivityLapsState {
  return { ...state, custom: state.custom.filter((lap) => lap.id !== id) };
}

/* -------------------------------------------------------------------------- */
/* Lap metrics, drift, and side-by-side overlay                               */
/* -------------------------------------------------------------------------- */

export type LapStats = {
  durationSeconds: number;
  distanceMeters: number | null;
  averageWatts: number | null;
  averageHeartRate: number | null;
  maxHeartRate: number | null;
  averageCadence: number | null;
  averageSpeedMps: number | null;
  elevationGainMeters: number | null;
  /** Efficiency change from the first half to the second half, in percent. */
  driftPercent: number | null;
};

export type ResolvedLap = LapRange & { id: string; label: string };

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Percentage drop in efficiency (power or speed per heartbeat) from the first
 * half of the index range to the second half. Positive means the athlete
 * slowed or needed more heart rate for the same work. Null when the range is
 * too short or lacks heart rate or effort data.
 */
export function lapDriftPercent(
  streams: ActivityStreams,
  startIndex: number,
  endIndex: number,
): number | null {
  const from = Math.max(0, Math.min(streams.time.length - 1, Math.min(startIndex, endIndex)));
  const to = Math.max(0, Math.min(streams.time.length - 1, Math.max(startIndex, endIndex)));
  if (to - from < 2) return null;
  const startTime = finite(streams.time[from]);
  const endTime = finite(streams.time[to]);
  if (startTime === null || endTime === null || endTime - startTime < 30) return null;
  const midpoint = (startTime + endTime) / 2;

  let hasPower = false;
  for (let index = from; index <= to; index += 1) {
    const watts = finite(streams.watts[index]);
    if (watts !== null && watts > 0) {
      hasPower = true;
      break;
    }
  }
  const effortAt = (index: number): number | null => {
    const watts = finite(streams.watts[index]);
    if (hasPower) return watts !== null && watts > 0 ? watts : null;
    const speed = finite(streams.speed[index]);
    return speed !== null && speed > 0 ? speed : null;
  };

  let effortFirst = 0;
  let effortSecond = 0;
  let hrFirst = 0;
  let hrSecond = 0;
  let durationFirst = 0;
  let durationSecond = 0;

  for (let index = from; index < to; index += 1) {
    const start = finite(streams.time[index]);
    const end = finite(streams.time[index + 1]);
    if (start === null || end === null || end <= start) continue;
    const effort = effortAt(index);
    const hr = finite(streams.heartrate[index]);
    if (effort === null || hr === null || hr <= 0) continue;
    const firstPart = Math.max(0, Math.min(end, midpoint) - start);
    const secondPart = Math.max(0, end - Math.max(start, midpoint));
    if (firstPart > 0) {
      effortFirst += effort * firstPart;
      hrFirst += hr * firstPart;
      durationFirst += firstPart;
    }
    if (secondPart > 0) {
      effortSecond += effort * secondPart;
      hrSecond += hr * secondPart;
      durationSecond += secondPart;
    }
  }
  if (durationFirst < 20 || durationSecond < 20) return null;
  const efficiencyFirst = effortFirst / hrFirst;
  const efficiencySecond = effortSecond / hrSecond;
  if (!(efficiencyFirst > 0) || !(efficiencySecond > 0)) return null;
  const drift = ((efficiencyFirst - efficiencySecond) / efficiencyFirst) * 100;
  if (!Number.isFinite(drift)) return null;
  return Math.round(drift * 10) / 10;
}

/** Summary metrics for one lap range. Time-weighting uses sample gaps. */
export function computeLapStats(
  streams: ActivityStreams,
  lap: LapRange,
): LapStats | null {
  const count = streams.time.length;
  const start = Math.max(0, Math.min(count - 1, Math.min(lap.startIndex, lap.endIndex)));
  const end = Math.max(0, Math.min(count - 1, Math.max(lap.startIndex, lap.endIndex)));
  if (end <= start) return null;
  const startTime = finite(streams.time[start]);
  const endTime = finite(streams.time[end]);
  if (startTime === null || endTime === null) return null;
  const durationSeconds = endTime - startTime;
  if (!(durationSeconds > 0)) return null;

  let wattsEnergy = 0;
  let wattsTime = 0;
  let hrEnergy = 0;
  let hrTime = 0;
  let maxHr: number | null = null;
  let cadenceEnergy = 0;
  let cadenceTime = 0;
  let speedEnergy = 0;
  let speedTime = 0;
  let elevationGain = 0;
  let hasElevation = false;
  let lastAltitude: number | null = null;

  for (let index = start; index <= end; index += 1) {
    const watts = finite(streams.watts[index]);
    const hr = finite(streams.heartrate[index]);
    const cadence = finite(streams.cadence[index]);
    const speed = finite(streams.speed[index]);
    const altitude = finite(streams.altitude[index]);
    if (hr !== null && hr > 0 && (maxHr === null || hr > maxHr)) maxHr = hr;
    if (altitude !== null) {
      if (lastAltitude !== null && altitude > lastAltitude) {
        elevationGain += altitude - lastAltitude;
        hasElevation = true;
      }
      lastAltitude = altitude;
    }
    if (index === end) break;
    const nextTime = finite(streams.time[index + 1]);
    if (nextTime === null || nextTime <= (finite(streams.time[index]) ?? nextTime)) {
      continue;
    }
    const dt = nextTime - (finite(streams.time[index]) ?? nextTime);
    if (watts !== null && watts >= 0) {
      wattsEnergy += watts * dt;
      wattsTime += dt;
    }
    if (hr !== null && hr > 0) {
      hrEnergy += hr * dt;
      hrTime += dt;
    }
    if (cadence !== null && cadence > 0) {
      cadenceEnergy += cadence * dt;
      cadenceTime += dt;
    }
    if (speed !== null && speed > 0) {
      speedEnergy += speed * dt;
      speedTime += dt;
    }
  }

  const firstDistance = finite(streams.distance[start]);
  const lastDistance = finite(streams.distance[end]);
  const distanceMeters =
    firstDistance !== null && lastDistance !== null && lastDistance > firstDistance
      ? lastDistance - firstDistance
      : null;
  const averageSpeedMps =
    speedTime > 0
      ? speedEnergy / speedTime
      : distanceMeters !== null
        ? distanceMeters / durationSeconds
        : null;

  return {
    durationSeconds: Math.round(durationSeconds),
    distanceMeters: distanceMeters !== null ? Math.round(distanceMeters) : null,
    averageWatts: wattsTime > 0 ? Math.round(wattsEnergy / wattsTime) : null,
    averageHeartRate: hrTime > 0 ? Math.round(hrEnergy / hrTime) : null,
    maxHeartRate: maxHr !== null ? Math.round(maxHr) : null,
    averageCadence:
      cadenceTime > 0 ? Math.round(cadenceEnergy / cadenceTime) : null,
    averageSpeedMps:
      averageSpeedMps !== null ? Math.round(averageSpeedMps * 100) / 100 : null,
    elevationGainMeters: hasElevation ? Math.round(elevationGain) : null,
    driftPercent: lapDriftPercent(streams, start, end),
  };
}

export type LapColumnId =
  | "duration"
  | "distance"
  | "power"
  | "heartRate"
  | "maxHeartRate"
  | "pace"
  | "cadence"
  | "elevation"
  | "drift";

export const LAP_COLUMN_OPTIONS: readonly { id: LapColumnId; label: string }[] = [
  { id: "duration", label: "Time" },
  { id: "distance", label: "Distance" },
  { id: "power", label: "Power" },
  { id: "heartRate", label: "Avg HR" },
  { id: "maxHeartRate", label: "Max HR" },
  { id: "pace", label: "Pace" },
  { id: "cadence", label: "Cadence" },
  { id: "elevation", label: "Elev gain" },
  { id: "drift", label: "Drift" },
];

export const DEFAULT_LAP_COLUMNS: readonly LapColumnId[] = [
  "duration",
  "distance",
  "power",
  "heartRate",
  "pace",
  "drift",
];

export type LapRow = {
  id: string;
  label: string;
  range: LapRange;
  stats: LapStats;
  /** Difference to the first lap for comparable columns, in native units. */
  delta: {
    durationSeconds: number | null;
    averageWatts: number | null;
    averageHeartRate: number | null;
    driftPercent: number | null;
  };
};

/** Compare laps against each other. Deltas are relative to the first lap. */
export function compareLaps(
  streams: ActivityStreams | null | undefined,
  laps: readonly ResolvedLap[],
): LapRow[] {
  if (!streams) return [];
  const rows: LapRow[] = [];
  for (const lap of laps) {
    const stats = computeLapStats(streams, lap);
    if (!stats) continue;
    rows.push({
      id: lap.id,
      label: lap.label,
      range: { startIndex: lap.startIndex, endIndex: lap.endIndex },
      stats,
      delta: {
        durationSeconds: null,
        averageWatts: null,
        averageHeartRate: null,
        driftPercent: null,
      },
    });
  }
  const first = rows[0];
  if (first) {
    for (let index = 1; index < rows.length; index += 1) {
      const row = rows[index]!;
      row.delta = {
        durationSeconds: row.stats.durationSeconds - first.stats.durationSeconds,
        averageWatts:
          row.stats.averageWatts !== null && first.stats.averageWatts !== null
            ? row.stats.averageWatts - first.stats.averageWatts
            : null,
        averageHeartRate:
          row.stats.averageHeartRate !== null &&
          first.stats.averageHeartRate !== null
            ? row.stats.averageHeartRate - first.stats.averageHeartRate
            : null,
        driftPercent:
          row.stats.driftPercent !== null && first.stats.driftPercent !== null
            ? Math.round((row.stats.driftPercent - first.stats.driftPercent) * 10) / 10
            : null,
      };
    }
  }
  return rows;
}

export type LapOverlayMetric = "heartrate" | "watts" | "speed" | "cadence";

export const LAP_OVERLAY_METRICS: readonly {
  id: LapOverlayMetric;
  label: string;
}[] = [
  { id: "heartrate", label: "Heart rate" },
  { id: "watts", label: "Power" },
  { id: "speed", label: "Pace / speed" },
  { id: "cadence", label: "Cadence" },
];

export type LapOverlaySeries = {
  id: string;
  label: string;
  values: (number | null)[];
};

export type LapOverlay = {
  metric: LapOverlayMetric;
  /** Sample positions from 0 to 100 percent of each lap. */
  percent: number[];
  series: LapOverlaySeries[];
};

/**
 * Resample each lap onto a shared 0–100% axis by elapsed time, so laps of
 * different length can sit side by side and show pacing or heart rate drift.
 * Missing samples stay null.
 */
export function buildLapOverlay(
  streams: ActivityStreams | null | undefined,
  laps: readonly ResolvedLap[],
  metric: LapOverlayMetric,
  samples = 60,
): LapOverlay | null {
  if (!streams) return null;
  const values =
    metric === "heartrate"
      ? streams.heartrate
      : metric === "watts"
        ? streams.watts
        : metric === "speed"
          ? streams.speed
          : streams.cadence;
  if (!values.some((value) => finite(value) !== null)) return null;
  const count = Math.min(samples, 120);
  if (count < 2) return null;
  const percent = Array.from({ length: count }, (_, index) =>
    Math.round((index / (count - 1)) * 100),
  );
  const series: LapOverlaySeries[] = [];

  for (const lap of laps) {
    const start = Math.max(0, Math.min(streams.time.length - 1, Math.min(lap.startIndex, lap.endIndex)));
    const end = Math.max(0, Math.min(streams.time.length - 1, Math.max(lap.startIndex, lap.endIndex)));
    const startTime = finite(streams.time[start]);
    const endTime = finite(streams.time[end]);
    if (startTime === null || endTime === null || endTime <= startTime || end <= start) {
      continue;
    }
    const resampled: (number | null)[] = [];
    let cursor = start;
    for (let index = 0; index < count; index += 1) {
      const target = startTime + ((endTime - startTime) * index) / (count - 1);
      while (
        cursor < end &&
        (finite(streams.time[cursor + 1]) ?? Infinity) <= target
      ) {
        cursor += 1;
      }
      const raw: number | null = finite(values[cursor]) ?? null;
      resampled.push(
        raw === null
          ? null
          : metric === "watts"
            ? Math.round(raw)
            : Math.round(raw * 100) / 100,
      );
    }
    series.push({ id: lap.id, label: lap.label, values: resampled });
  }

  if (series.length === 0) return null;
  return { metric, percent, series };
}

/**
 * Map a start and end time in seconds onto the nearest stream sample range.
 * Used when the athlete types a custom lap from the time they remember.
 * Null when the range is shorter than 5 seconds or falls outside the stream.
 */
export function lapRangeFromTimes(
  streams: ActivityStreams,
  startSeconds: number,
  endSeconds: number,
): LapRange | null {
  if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds)) return null;
  const start = Math.min(startSeconds, endSeconds);
  const end = Math.max(startSeconds, endSeconds);
  if (!(end - start >= 5)) return null;
  const count = streams.time.length;
  if (count < 2) return null;
  const firstTime = streams.time[0];
  const lastTime = streams.time[count - 1];
  if (typeof firstTime !== "number" || typeof lastTime !== "number") return null;
  if (end <= firstTime || start >= lastTime) return null;
  let startIndex = -1;
  let endIndex = -1;
  for (let index = 0; index < count; index += 1) {
    const time = streams.time[index];
    if (typeof time !== "number" || !Number.isFinite(time)) continue;
    if (startIndex < 0 && time >= start) startIndex = index;
    if (time <= end) endIndex = index;
    else break;
  }
  if (startIndex < 0 || endIndex < 0 || endIndex <= startIndex) return null;
  return { startIndex, endIndex };
}

/** Short text for a lap range, such as "12:30–17:45". */
export function formatLapRange(streams: ActivityStreams, lap: LapRange): string {
  const start = streams.time[lap.startIndex] ?? 0;
  const end = streams.time[lap.endIndex] ?? start;
  return `${formatDuration(start)}–${formatDuration(end)}`;
}

export function formatLapPace(
  speedMps: number | null,
  group: SportGroupId,
  unitSystem: UnitSystem,
): string | null {
  if (speedMps === null || speedMps <= 0) return null;
  if (group === "run" || group === "walk") {
    const secondsPerKm = 1_000 / speedMps;
    const value = unitSystem === "imperial" ? secondsPerKm * 1.609_344 : secondsPerKm;
    return `${formatDuration(value)} /${unitSystem === "imperial" ? "mi" : "km"}`;
  }
  if (group === "swim") {
    const value = 100 / speedMps;
    return `${formatDuration(value)} /100m`;
  }
  const kmh = speedMps * 3.6;
  return unitSystem === "imperial"
    ? `${(kmh / 1.609_344).toFixed(1)} mph`
    : `${kmh.toFixed(1)} km/h`;
}

export function formatLapDistance(
  meters: number | null,
  unitSystem: UnitSystem,
): string {
  return meters === null ? "—" : formatDistanceShort(meters, unitSystem);
}

export function formatLapDrift(value: number | null): string {
  if (value === null) return "—";
  const rounded = Math.round(value * 10) / 10;
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded.toFixed(1)}%`;
}
