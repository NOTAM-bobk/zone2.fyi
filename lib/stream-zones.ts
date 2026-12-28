import { z } from "zod";
import type { ActivityStreams } from "@/lib/intervals/types";
import type { SportGroupId } from "@/lib/sports";
import type { UnitSystem } from "@/lib/units";

/**
 * Custom zones for any activity stream. Athletes pick the stream, the sport,
 * and their own anchor values (not percentages of a threshold). The same sets
 * drive time in zones on activity pages and workout targets in plain text.
 *
 * Anchors and zone bounds are stored in the stream's anchor unit: W for power,
 * bpm for heart rate, km/h for speed (raw streams are m/s), rpm for cadence,
 * metres for altitude, and °C for temperature. Read-only displays can convert
 * altitude, speed, and temperature for imperial units.
 */

export const STREAM_ZONE_STORAGE_KEY = "splitline:stream-zones:v1";
export const STREAM_ZONE_EVENT = "splitline:stream-zones-changed";
export const MAX_ZONE_SETS = 30;
export const MAX_ZONE_ANCHORS = 12;
export const MAX_ZONE_NAME_LENGTH = 60;
export const MAX_ZONE_LABEL_LENGTH = 24;

export const STREAM_ZONE_STREAMS = [
  "watts",
  "heartrate",
  "speed",
  "cadence",
  "altitude",
  "temp",
] as const;
export type StreamZoneStream = (typeof STREAM_ZONE_STREAMS)[number];

export const STREAM_ZONE_SPORTS = [
  "all",
  "run",
  "ride",
  "swim",
  "other",
] as const;
export type StreamZoneSport = (typeof STREAM_ZONE_SPORTS)[number];

export const STREAM_ZONE_SPORT_LABELS: Record<StreamZoneSport, string> = {
  all: "All sports",
  run: "Run",
  ride: "Ride",
  swim: "Swim",
  other: "Other sports",
};

export type StreamZoneMeta = {
  id: StreamZoneStream;
  label: string;
  /** Unit for anchors and stored bounds. */
  unit: string;
  hint: string;
  /** Convert a raw activity stream value into the anchor unit. */
  fromRaw: (value: number) => number;
};

const KM_PER_MILE = 1.609_344;
const FEET_PER_METER = 3.280_839_895;

export const STREAM_ZONE_META: Record<StreamZoneStream, StreamZoneMeta> = {
  watts: {
    id: "watts",
    label: "Power",
    unit: "W",
    hint: "Anchor values in watts, for example 120, 180, 240, 300.",
    fromRaw: (value) => value,
  },
  heartrate: {
    id: "heartrate",
    label: "Heart rate",
    unit: "bpm",
    hint: "Anchor values in beats per minute, for example 120, 140, 155, 170.",
    fromRaw: (value) => value,
  },
  speed: {
    id: "speed",
    label: "Speed",
    unit: "km/h",
    hint: "Anchor values in km/h. The recorded speed stream is in m/s and is converted for you.",
    fromRaw: (value) => value * 3.6,
  },
  cadence: {
    id: "cadence",
    label: "Cadence",
    unit: "rpm",
    hint: "Anchor values in steps or revolutions per minute, for example 70, 80, 90, 100.",
    fromRaw: (value) => value,
  },
  altitude: {
    id: "altitude",
    label: "Altitude",
    unit: "m",
    hint: "Anchor values in metres, for example 0, 500, 1000, 1500.",
    fromRaw: (value) => value,
  },
  temp: {
    id: "temp",
    label: "Temperature",
    unit: "°C",
    hint: "Anchor values in degrees Celsius, for example 0, 10, 20, 30.",
    fromRaw: (value) => value,
  },
};

/** Starter anchors offered when an athlete opens a new zone set. */
export const DEFAULT_ZONE_ANCHORS: Record<StreamZoneStream, number[]> = {
  watts: [150, 200, 250, 300],
  heartrate: [120, 140, 155, 170],
  speed: [8, 12, 16, 20],
  cadence: [70, 80, 90, 100],
  altitude: [0, 500, 1000, 1500],
  temp: [0, 10, 20, 30],
};

export type StreamZoneSet = {
  id: string;
  name: string;
  stream: StreamZoneStream;
  sport: StreamZoneSport;
  /** Strictly increasing anchor values in the stream's anchor unit. */
  anchors: number[];
  /** One name per zone (anchors.length + 1). Empty names fall back to "Zone N". */
  zoneNames: string[];
  updatedAt: string;
};

export type ZoneInputErrors = {
  name?: string;
  anchors?: string;
  zoneNames?: string;
};

export type ZoneInput = {
  name: string;
  stream: StreamZoneStream;
  sport: StreamZoneSport;
  anchors: ReadonlyArray<number | string | null | undefined>;
  zoneNames?: ReadonlyArray<string | null | undefined>;
};

export type ZoneInputResult =
  | {
      ok: true;
      value: {
        name: string;
        stream: StreamZoneStream;
        sport: StreamZoneSport;
        anchors: number[];
        zoneNames: string[];
      };
    }
  | { ok: false; errors: ZoneInputErrors };

function parseAnchorValue(value: number | string | null | undefined): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(",", ".");
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Trim a zone name and fall back to "Zone N" when it is empty. */
export function defaultZoneName(index: number): string {
  return `Zone ${index + 1}`;
}

export function normalizeZoneNames(
  zoneCount: number,
  names: ReadonlyArray<string | null | undefined> = [],
): string[] {
  const result: string[] = [];
  for (let index = 0; index < zoneCount; index += 1) {
    const trimmed = (names[index] ?? "").trim().slice(0, MAX_ZONE_LABEL_LENGTH);
    result.push(trimmed || defaultZoneName(index));
  }
  return result;
}

/** Validate raw editor input and return clean zone values. */
export function validateZoneSetInput(input: ZoneInput): ZoneInputResult {
  const errors: ZoneInputErrors = {};
  const name = input.name.trim();
  if (!name) {
    errors.name = "Enter a name for this zone set.";
  } else if (name.length > MAX_ZONE_NAME_LENGTH) {
    errors.name = `Keep the name to ${MAX_ZONE_NAME_LENGTH} characters or fewer.`;
  }

  const anchors: number[] = [];
  let anchorsError: string | null = null;
  if (input.anchors.length === 0) {
    anchorsError = "Add at least one anchor value.";
  } else if (input.anchors.length > MAX_ZONE_ANCHORS) {
    anchorsError = `Use up to ${MAX_ZONE_ANCHORS} anchor values.`;
  } else {
    for (let index = 0; index < input.anchors.length; index += 1) {
      const raw = input.anchors[index];
      const parsed = parseAnchorValue(raw);
      if (parsed === null) {
        anchorsError = `Anchor ${index + 1} must be a number.`;
        break;
      }
      const previous = anchors[anchors.length - 1];
      if (previous !== undefined && parsed <= previous) {
        anchorsError = `Anchor ${index + 1} must be higher than anchor ${index}.`;
        break;
      }
      anchors.push(parsed);
    }
  }
  if (anchorsError) errors.anchors = anchorsError;

  const rawNames = input.zoneNames ?? [];
  let zoneNamesError: string | null = null;
  const nameCount = Math.min(anchors.length + 1, rawNames.length);
  for (let index = 0; index < nameCount; index += 1) {
    const value = rawNames[index];
    if (typeof value === "string" && value.trim().length > MAX_ZONE_LABEL_LENGTH) {
      zoneNamesError = `Keep zone names to ${MAX_ZONE_LABEL_LENGTH} characters or fewer.`;
      break;
    }
  }
  if (zoneNamesError) errors.zoneNames = zoneNamesError;

  if (errors.name || errors.anchors || errors.zoneNames) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: {
      name,
      stream: input.stream,
      sport: input.sport,
      anchors,
      zoneNames: normalizeZoneNames(anchors.length + 1, rawNames),
    },
  };
}

const storedSetSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    name: z.string().trim().min(1).max(MAX_ZONE_NAME_LENGTH),
    stream: z.enum(STREAM_ZONE_STREAMS),
    sport: z.enum(STREAM_ZONE_SPORTS).default("all"),
    anchors: z
      .array(z.number().finite())
      .min(1)
      .max(MAX_ZONE_ANCHORS)
      .refine(
        (values) => values.every((value, index) => index === 0 || value > values[index - 1]!),
        "Zone anchors must go up.",
      ),
    zoneNames: z.array(z.string()).max(64).default([]),
    updatedAt: z.string().max(40).default(""),
  })
  .strict();

export type StoredZoneParseSkip = { index: number; reason: string };

/** Parse saved zone sets. Bad rows are dropped instead of throwing. */
export function parseStreamZones(raw: string | null): StreamZoneSet[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const result: StreamZoneSet[] = [];
  for (const item of parsed) {
    const checked = storedSetSchema.safeParse(item);
    if (!checked.success) continue;
    const data = checked.data;
    if (seen.has(data.id)) continue;
    seen.add(data.id);
    const validNames = data.zoneNames.map((name) => name.slice(0, MAX_ZONE_LABEL_LENGTH));
    result.push({
      id: data.id,
      name: data.name.trim().slice(0, MAX_ZONE_NAME_LENGTH),
      stream: data.stream,
      sport: data.sport,
      anchors: [...data.anchors],
      zoneNames: normalizeZoneNames(data.anchors.length + 1, validNames),
      updatedAt: data.updatedAt,
    });
    if (result.length >= MAX_ZONE_SETS) break;
  }
  return result;
}

export function serializeStreamZones(sets: readonly StreamZoneSet[]): string {
  return JSON.stringify(sets.slice(0, MAX_ZONE_SETS));
}

export function createStreamZoneId(now: Date = new Date()): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `sz-${now.getTime().toString(36)}-${random}`;
}

/** Replace a set with the same id, or add it at the top. */
export function upsertStreamZone(
  sets: readonly StreamZoneSet[],
  next: StreamZoneSet,
): StreamZoneSet[] {
  const without = sets.filter((set) => set.id !== next.id);
  return [next, ...without].slice(0, MAX_ZONE_SETS);
}

export function removeStreamZone(
  sets: readonly StreamZoneSet[],
  id: string,
): StreamZoneSet[] {
  return sets.filter((set) => set.id !== id);
}

/** True when a zone set applies to an activity's sport group. */
export function zoneSetMatchesSport(
  set: Pick<StreamZoneSet, "sport">,
  sport: SportGroupId,
): boolean {
  if (set.sport === "all") return true;
  if (set.sport === "other") {
    return sport !== "run" && sport !== "ride" && sport !== "swim";
  }
  return set.sport === sport;
}

/* -------------------------------------------------------------------------- */
/* Zone bands and values                                                      */
/* -------------------------------------------------------------------------- */

export type ZoneBand = {
  index: number;
  name: string;
  /** Inclusive lower bound, or null for the open first zone. */
  min: number | null;
  /** Exclusive upper bound, or null for the open last zone. */
  max: number | null;
};

export function zoneCount(set: Pick<StreamZoneSet, "anchors">): number {
  return set.anchors.length + 1;
}

export function zoneNameAt(
  set: Pick<StreamZoneSet, "anchors" | "zoneNames">,
  index: number,
): string {
  const count = zoneCount(set);
  const safeIndex = Math.max(0, Math.min(count - 1, Math.round(index)));
  const name = set.zoneNames[safeIndex]?.trim();
  return name && name.length > 0 ? name : defaultZoneName(safeIndex);
}

export function zoneBandAt(
  set: Pick<StreamZoneSet, "anchors" | "zoneNames">,
  index: number,
): ZoneBand {
  const count = zoneCount(set);
  const safeIndex = Math.max(0, Math.min(count - 1, Math.round(index)));
  return {
    index: safeIndex,
    name: zoneNameAt(set, safeIndex),
    min: safeIndex === 0 ? null : (set.anchors[safeIndex - 1] ?? null),
    max: safeIndex >= set.anchors.length ? null : (set.anchors[safeIndex] ?? null),
  };
}

/**
 * Zone index for a value in anchor units. Bands are lower-inclusive and
 * upper-exclusive, so a value equal to an anchor starts the next zone.
 */
export function zoneIndexForValue(
  set: Pick<StreamZoneSet, "anchors">,
  value: number,
): number | null {
  if (!Number.isFinite(value)) return null;
  for (let index = 0; index < set.anchors.length; index += 1) {
    if (value < set.anchors[index]!) return index;
  }
  return set.anchors.length;
}

export function zoneAtValue(
  set: Pick<StreamZoneSet, "anchors" | "zoneNames">,
  value: number,
): ZoneBand | null {
  const index = zoneIndexForValue(set, value);
  if (index === null) return null;
  return zoneBandAt(set, index);
}

/* -------------------------------------------------------------------------- */
/* Streams, labels, and prescriptions                                         */
/* -------------------------------------------------------------------------- */

/** Raw activity stream values for a zone stream key. */
export function streamValuesForSet(
  streams: ActivityStreams,
  stream: StreamZoneStream,
): (number | null)[] {
  switch (stream) {
    case "watts":
      return streams.watts;
    case "heartrate":
      return streams.heartrate;
    case "speed":
      return streams.speed;
    case "cadence":
      return streams.cadence;
    case "altitude":
      return streams.altitude;
    case "temp":
      return streams.temp;
  }
}

/** True when the stream has at least one numeric sample. */
export function streamHasValues(values: readonly (number | null)[]): boolean {
  return values.some(
    (value) => typeof value === "number" && Number.isFinite(value),
  );
}

function formatNumber(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(1).replace(/\.0$/, "");
}

export function formatZoneNumber(value: number): string {
  return formatNumber(value);
}

/** Convert a stored anchor/bound value into the display unit. */
export function convertZoneValueForDisplay(
  stream: StreamZoneStream,
  value: number,
  unitSystem: UnitSystem,
): number {
  if (unitSystem !== "imperial") return value;
  if (stream === "speed") return value / KM_PER_MILE;
  if (stream === "altitude") return value * FEET_PER_METER;
  if (stream === "temp") return (value * 9) / 5 + 32;
  return value;
}

export function zoneDisplayUnit(
  stream: StreamZoneStream,
  unitSystem: UnitSystem = "metric",
): string {
  if (unitSystem === "imperial") {
    if (stream === "speed") return "mph";
    if (stream === "altitude") return "ft";
    if (stream === "temp") return "°F";
  }
  return STREAM_ZONE_META[stream].unit;
}

/** Plain range text for a zone, for example "250–280 W" or "< 150 W". */
export function zoneRangeLabel(
  set: Pick<StreamZoneSet, "anchors" | "zoneNames" | "stream">,
  index: number,
  unitSystem: UnitSystem = "metric",
): string {
  const band = zoneBandAt(set, index);
  const unit = zoneDisplayUnit(set.stream, unitSystem);
  const format = (value: number) =>
    formatNumber(convertZoneValueForDisplay(set.stream, value, unitSystem));
  if (band.min !== null && band.max !== null) {
    return `${format(band.min)}–${format(band.max)} ${unit}`;
  }
  if (band.max !== null) return `< ${format(band.max)} ${unit}`;
  if (band.min !== null) return `≥ ${format(band.min)} ${unit}`;
  return unit;
}

/** Workout target text for a zone, for example "Z3 250–280 W". */
export function buildZonePrescription(
  set: Pick<StreamZoneSet, "anchors" | "zoneNames" | "stream">,
  index: number,
): string {
  const band = zoneBandAt(set, index);
  return `Z${band.index + 1} ${zoneRangeLabel(set, band.index)}`;
}

/** Target bounds in raw stream units, for comparing against recorded data. */
export function zoneRawTarget(
  set: Pick<StreamZoneSet, "anchors" | "stream" | "zoneNames">,
  index: number,
): { min: number | null; max: number | null; label: string } {
  const band = zoneBandAt(set, index);
  const convert = (value: number | null): number | null => {
    if (value === null) return null;
    if (set.stream === "speed") return value / 3.6;
    return value;
  };
  return {
    min: convert(band.min),
    max: convert(band.max),
    label: buildZonePrescription(set, band.index),
  };
}

/* -------------------------------------------------------------------------- */
/* Time in zones                                                              */
/* -------------------------------------------------------------------------- */

export type ZoneTimeBucket = ZoneBand & {
  seconds: number;
  percent: number;
};

export type ZoneTimeSummary = {
  totalSeconds: number;
  buckets: ZoneTimeBucket[];
};

function stepSeconds(
  timeSeconds: ReadonlyArray<number | null> | null | undefined,
  index: number,
  totalSamples: number,
  previousStep: number,
): number {
  if (!timeSeconds) return 1;
  const start = timeSeconds[index];
  if (typeof start !== "number" || !Number.isFinite(start)) return previousStep;
  const next = timeSeconds[index + 1];
  if (index < totalSamples - 1) {
    if (typeof next !== "number" || !Number.isFinite(next)) return previousStep;
    const delta = next - start;
    if (!(delta > 0)) return previousStep;
    return Math.min(30, Math.max(0.1, delta));
  }
  return previousStep;
}

/**
 * Time spent in each zone for raw stream values. Each sample counts for the
 * gap to the next time sample (1 second when no time axis exists), capped at
 * 30 seconds so dropouts do not inflate one zone. Null samples are skipped.
 */
export function computeZoneTime(
  values: ReadonlyArray<number | null>,
  timeSeconds: ReadonlyArray<number | null> | null | undefined,
  set: Pick<StreamZoneSet, "anchors" | "zoneNames" | "stream">,
): ZoneTimeSummary {
  const count = zoneCount(set);
  const seconds = new Array<number>(count).fill(0);
  const meta = STREAM_ZONE_META[set.stream];
  const length = Math.min(values.length, timeSeconds ? timeSeconds.length : values.length);
  let previousStep = 1;
  for (let index = 0; index < length; index += 1) {
    const raw = values[index];
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    const step = stepSeconds(timeSeconds, index, length, previousStep);
    if (timeSeconds) previousStep = step;
    const zoneIndex = zoneIndexForValue(set, meta.fromRaw(raw));
    if (zoneIndex === null) continue;
    seconds[zoneIndex] = (seconds[zoneIndex] ?? 0) + step;
  }
  const totalSeconds = seconds.reduce((sum, value) => sum + value, 0);
  const buckets: ZoneTimeBucket[] = seconds.map((value, index) => ({
    ...zoneBandAt(set, index),
    seconds: value,
    percent: totalSeconds > 0 ? (value / totalSeconds) * 100 : 0,
  }));
  return { totalSeconds, buckets };
}
