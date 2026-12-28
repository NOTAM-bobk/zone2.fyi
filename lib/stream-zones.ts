import { z } from "zod";
import type { ActivityStreams } from "@/lib/intervals/types";
import type { SportGroupId } from "@/lib/sports";
import type { UnitSystem } from "@/lib/units";

/**
 * Custom zones for any activity stream. Athletes pick the stream, the sport,
 * and their own anchor values (not percentages of a threshold). The same sets
 * drive time in zones on activity pages, workout targets in the workout
 * builder, and target prescriptions in plans.
 *
 * Anchors and zone bounds are stored in the stream's anchor unit: W for power,
 * bpm for heart rate, km/h for speed, seconds per kilometre for pace, rpm for
 * cadence, metres for altitude, °C for temperature, % for gradient, m/h for
 * climb rate, metres per step for step length, and km for distance. Raw
 * streams are m/s for speed and m for distance. Pace anchors go from fastest
 * to slowest, so zone 1 is the slowest band and the top zone is the fastest.
 * Read-only displays can convert altitude, speed, pace, and temperature for
 * imperial units.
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
  "pace",
  "speed",
  "cadence",
  "altitude",
  "gradient",
  "climb",
  "stride",
  "distance",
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

export type StreamZoneValueFormat = "number" | "pace";

export type StreamZoneMeta = {
  id: StreamZoneStream;
  label: string;
  /** Unit for anchors and stored bounds. */
  unit: string;
  hint: string;
  /** Convert a raw activity stream value into the anchor unit. */
  fromRaw: (value: number) => number;
  /** Display format for anchors and bounds. Defaults to a plain number. */
  format?: StreamZoneValueFormat;
  /** True when values are computed from other streams instead of read raw. */
  derived?: boolean;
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
  pace: {
    id: "pace",
    label: "Pace",
    unit: "min/km",
    hint: "Anchor values as min/km, fastest first, for example 5:00, 5:30, 6:00, 6:30. Zone 1 is the slowest band.",
    fromRaw: (value) =>
      value > 0 ? 1_000 / value : Number.POSITIVE_INFINITY,
    format: "pace",
    derived: true,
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
  gradient: {
    id: "gradient",
    label: "Gradient",
    unit: "%",
    hint: "Anchor values as grade percent, for example -5, 0, 3, 6, 10. Calculated from altitude and speed or distance.",
    fromRaw: (value) => value,
    derived: true,
  },
  climb: {
    id: "climb",
    label: "Climb rate",
    unit: "m/h",
    hint: "Anchor values in metres of climb per hour, for example 0, 300, 600, 900. Calculated from altitude and time.",
    fromRaw: (value) => value,
    derived: true,
  },
  stride: {
    id: "stride",
    label: "Step length",
    unit: "m",
    hint: "Anchor values in metres per step, for example 0.8, 1.0, 1.2, 1.4. Works best for running streams.",
    fromRaw: (value) => value,
    derived: true,
  },
  distance: {
    id: "distance",
    label: "Distance",
    unit: "km",
    hint: "Anchor values in kilometres from the start, for example 5, 10, 20, 42.",
    fromRaw: (value) => value / 1_000,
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
  pace: [300, 330, 360, 390],
  speed: [8, 12, 16, 20],
  cadence: [70, 80, 90, 100],
  altitude: [0, 500, 1000, 1500],
  gradient: [-5, 0, 3, 6, 10],
  climb: [0, 300, 600, 900],
  stride: [0.8, 1.0, 1.2, 1.4],
  distance: [5, 10, 20, 42],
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

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

const PACE_INPUT_PATTERN = /^(\d{1,2}):([0-5]\d)$/;

/**
 * Parse one anchor field for a stream. Pace accepts min/km text like "5:30"
 * and returns seconds per kilometre; the other streams accept plain numbers.
 */
export function parseZoneAnchorValue(
  stream: StreamZoneStream,
  value: number | string | null | undefined,
): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (stream === "pace") {
    const match = PACE_INPUT_PATTERN.exec(trimmed);
    if (!match) return null;
    const seconds = Number(match[1]) * 60 + Number(match[2]);
    return seconds > 0 ? seconds : null;
  }
  const parsed = Number(trimmed.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

function parseAnchorValue(
  stream: StreamZoneStream,
  value: number | string | null | undefined,
): number | null {
  return parseZoneAnchorValue(stream, value);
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
      const parsed = parseAnchorValue(input.stream, raw);
      if (parsed === null) {
        anchorsError =
          input.stream === "pace"
            ? `Anchor ${index + 1} must be a time like 5:30.`
            : `Anchor ${index + 1} must be a number.`;
        break;
      }
      const previous = anchors[anchors.length - 1];
      if (previous !== undefined && parsed <= previous) {
        anchorsError =
          input.stream === "pace"
            ? `Anchor ${index + 1} must be slower than anchor ${index}.`
            : `Anchor ${index + 1} must be higher than anchor ${index}.`;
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

/**
 * Pace anchors are ordered fastest to slowest, but pace zones read best from
 * slowest (zone 1) to fastest (top zone), so pace bands are reversed.
 */
function hasReversedZones(stream: StreamZoneStream): boolean {
  return stream === "pace";
}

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
  set: Pick<StreamZoneSet, "anchors" | "zoneNames" | "stream">,
  index: number,
): ZoneBand {
  const count = zoneCount(set);
  const safeIndex = Math.max(0, Math.min(count - 1, Math.round(index)));
  const anchors = set.anchors;
  if (hasReversedZones(set.stream)) {
    const last = anchors.length - 1;
    const min =
      safeIndex === 0
        ? (anchors[last] ?? null)
        : safeIndex === count - 1
          ? null
          : (anchors[last - safeIndex] ?? null);
    const max =
      safeIndex === 0
        ? null
        : safeIndex === count - 1
          ? (anchors[0] ?? null)
          : (anchors[last - safeIndex + 1] ?? null);
    return { index: safeIndex, name: zoneNameAt(set, safeIndex), min, max };
  }
  return {
    index: safeIndex,
    name: zoneNameAt(set, safeIndex),
    min: safeIndex === 0 ? null : (set.anchors[safeIndex - 1] ?? null),
    max: safeIndex >= set.anchors.length ? null : (set.anchors[safeIndex] ?? null),
  };
}

/**
 * Zone index for a value in anchor units. Bands are lower-inclusive and
 * upper-exclusive, so a value equal to an anchor starts the next zone. Pace
 * bands run slowest first, so smaller sec/km values land in higher zones.
 */
export function zoneIndexForValue(
  set: Pick<StreamZoneSet, "anchors" | "stream">,
  value: number,
): number | null {
  if (!Number.isFinite(value)) return null;
  const anchors = set.anchors;
  if (hasReversedZones(set.stream)) {
    let standard = 0;
    for (let index = 0; index < anchors.length; index += 1) {
      if (value >= anchors[index]!) standard = index + 1;
      else break;
    }
    return anchors.length - standard;
  }
  for (let index = 0; index < anchors.length; index += 1) {
    if (value < anchors[index]!) return index;
  }
  return anchors.length;
}

export function zoneAtValue(
  set: Pick<StreamZoneSet, "anchors" | "zoneNames" | "stream">,
  value: number,
): ZoneBand | null {
  const index = zoneIndexForValue(set, value);
  if (index === null) return null;
  return zoneBandAt(set, index);
}

/* -------------------------------------------------------------------------- */
/* Streams, labels, and prescriptions                                         */
/* -------------------------------------------------------------------------- */

function speedMpsAt(
  streams: ActivityStreams,
  index: number,
): number | null {
  const direct = streams.speed[index];
  if (isFiniteNumber(direct) && direct > 0) return direct;
  const time = streams.time[index];
  if (!isFiniteNumber(time)) return null;
  const distance = streams.distance;
  const nextTime = streams.time[index + 1];
  const nextDistance = distance[index + 1];
  const here = distance[index];
  if (
    isFiniteNumber(nextTime) &&
    isFiniteNumber(nextDistance) &&
    isFiniteNumber(here) &&
    nextTime > time &&
    nextDistance > here
  ) {
    return (nextDistance - here) / (nextTime - time);
  }
  const previousTime = streams.time[index - 1];
  const previousDistance = distance[index - 1];
  if (
    index > 0 &&
    isFiniteNumber(previousTime) &&
    isFiniteNumber(previousDistance) &&
    isFiniteNumber(here) &&
    time > previousTime &&
    here > previousDistance
  ) {
    return (here - previousDistance) / (time - previousTime);
  }
  return null;
}

/** Smoothed altitude change over a short window, for gradient and climb rate. */
function terrainValues(
  streams: ActivityStreams,
  kind: "gradient" | "climb",
): (number | null)[] {
  const length = streams.time.length;
  const values = new Array<number | null>(length).fill(null);
  const altitude = streams.altitude;
  const time = streams.time;
  const distance = streams.distance;
  for (let index = 1; index < length; index += 1) {
    const altNow = altitude[index];
    const timeNow = time[index];
    if (!isFiniteNumber(altNow) || !isFiniteNumber(timeNow)) continue;
    let base = -1;
    for (
      let cursor = index - 1;
      cursor >= 0 && cursor >= index - 12;
      cursor -= 1
    ) {
      const altThen = altitude[cursor];
      const timeThen = time[cursor];
      if (!isFiniteNumber(altThen) || !isFiniteNumber(timeThen)) break;
      base = cursor;
      const elapsed = timeNow - timeThen;
      const distanceNow = distance[index];
      const distanceThen = distance[cursor];
      const gained =
        isFiniteNumber(distanceNow) && isFiniteNumber(distanceThen)
          ? distanceNow - distanceThen
          : null;
      if ((gained !== null && gained >= 10) || elapsed >= 5) break;
    }
    if (base < 0) continue;
    const elapsed = timeNow - (time[base] as number);
    if (!(elapsed > 0)) continue;
    const climbed = altNow - (altitude[base] as number);
    if (kind === "climb") {
      values[index] = (climbed / elapsed) * 3_600;
      continue;
    }
    const distanceNow = distance[index];
    const distanceThen = distance[base];
    let horizontal: number | null = null;
    if (
      isFiniteNumber(distanceNow) &&
      isFiniteNumber(distanceThen) &&
      distanceNow > distanceThen
    ) {
      horizontal = distanceNow - distanceThen;
    } else {
      const startSpeed = speedMpsAt(streams, base);
      const endSpeed = speedMpsAt(streams, index);
      if (startSpeed !== null && endSpeed !== null) {
        horizontal = ((startSpeed + endSpeed) / 2) * elapsed;
      }
    }
    if (horizontal !== null && horizontal > 0) {
      values[index] = (climbed / horizontal) * 100;
    }
  }
  return values;
}

/**
 * Values for a zone stream, converted into the stream's anchor unit.
 * Recorded streams map each raw sample. Derived streams (pace, gradient,
 * climb rate, step length) are calculated from the recorded streams.
 */
export function streamValuesForSet(
  streams: ActivityStreams,
  stream: StreamZoneStream,
): (number | null)[] {
  const meta = STREAM_ZONE_META[stream];
  if (!meta.derived) {
    let raw: readonly (number | null)[];
    switch (stream) {
      case "watts":
        raw = streams.watts;
        break;
      case "heartrate":
        raw = streams.heartrate;
        break;
      case "speed":
        raw = streams.speed;
        break;
      case "cadence":
        raw = streams.cadence;
        break;
      case "altitude":
        raw = streams.altitude;
        break;
      case "distance":
        raw = streams.distance;
        break;
      case "temp":
        raw = streams.temp;
        break;
      default:
        raw = [];
        break;
    }
    return raw.map((value) =>
      isFiniteNumber(value) ? meta.fromRaw(value) : null,
    );
  }

  const length = streams.time.length;
  if (stream === "gradient" || stream === "climb") {
    return terrainValues(streams, stream);
  }
  const values = new Array<number | null>(length).fill(null);
  if (stream === "pace") {
    for (let index = 0; index < length; index += 1) {
      const speed = speedMpsAt(streams, index);
      values[index] = speed !== null && speed > 0 ? 1_000 / speed : null;
    }
    return values;
  }
  if (stream === "stride") {
    for (let index = 0; index < length; index += 1) {
      const speed = speedMpsAt(streams, index);
      const cadence = streams.cadence[index];
      values[index] =
        speed !== null && isFiniteNumber(cadence) && cadence > 0
          ? (speed * 60) / cadence
          : null;
    }
    return values;
  }
  return values;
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

/** Format seconds as min:sec, for example 330 becomes "5:30". */
export function formatPaceSeconds(value: number): string {
  const total = Math.max(0, Math.round(value));
  const hours = Math.floor(total / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Editor text for one anchor value in anchor units. */
export function formatZoneAnchorValue(
  stream: StreamZoneStream,
  value: number,
): string {
  if (STREAM_ZONE_META[stream].format === "pace") {
    return formatPaceSeconds(value);
  }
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
  if (stream === "pace") return value * KM_PER_MILE;
  if (stream === "distance") return value / KM_PER_MILE;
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
    if (stream === "pace") return "min/mi";
    if (stream === "distance") return "mi";
    if (stream === "altitude") return "ft";
    if (stream === "temp") return "°F";
  }
  return STREAM_ZONE_META[stream].unit;
}

/** Plain range text for a band in anchor units, for example "250–280 W". */
export function formatZoneRange(
  stream: StreamZoneStream,
  min: number | null,
  max: number | null,
  unitSystem: UnitSystem = "metric",
): string {
  const unit = zoneDisplayUnit(stream, unitSystem);
  const format = (value: number) =>
    formatZoneAnchorValue(
      stream,
      convertZoneValueForDisplay(stream, value, unitSystem),
    );
  if (min !== null && max !== null) {
    return `${format(min)}–${format(max)} ${unit}`;
  }
  if (max !== null) return `< ${format(max)} ${unit}`;
  if (min !== null) return `≥ ${format(min)} ${unit}`;
  return unit;
}

/** Plain range text for a zone, for example "250–280 W" or "< 150 W". */
export function zoneRangeLabel(
  set: Pick<StreamZoneSet, "anchors" | "zoneNames" | "stream">,
  index: number,
  unitSystem: UnitSystem = "metric",
): string {
  const band = zoneBandAt(set, index);
  return formatZoneRange(set.stream, band.min, band.max, unitSystem);
}

/** Workout target text for a zone, for example "Z3 250–280 W". */
export function buildZonePrescription(
  set: Pick<StreamZoneSet, "anchors" | "zoneNames" | "stream">,
  index: number,
  unitSystem: UnitSystem = "metric",
): string {
  const band = zoneBandAt(set, index);
  return `Z${band.index + 1} ${formatZoneRange(set.stream, band.min, band.max, unitSystem)}`;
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
    if (set.stream === "distance") return value * 1_000;
    if (set.stream === "pace") return value > 0 ? 1_000 / value : null;
    return value;
  };
  const min =
    set.stream === "pace" ? convert(band.max) : convert(band.min);
  const max =
    set.stream === "pace" ? convert(band.min) : convert(band.max);
  return {
    min,
    max,
    label: buildZonePrescription(set, band.index),
  };
}

/* -------------------------------------------------------------------------- */
/* Workout targets saved on forms and workout plans                           */
/* -------------------------------------------------------------------------- */

/**
 * A saved custom zone band used as a workout target. The bounds are copied
 * into the target, so a saved workout keeps its prescription even when the
 * zone set changes later.
 */
export const customZoneTargetSchema = z
  .object({
    type: z.literal("custom_zone"),
    setId: z.string().trim().min(1).max(64),
    setName: z.string().trim().min(1).max(MAX_ZONE_NAME_LENGTH),
    stream: z.enum(STREAM_ZONE_STREAMS),
    zoneIndex: z.number().int().min(0).max(MAX_ZONE_ANCHORS),
    zoneName: z.string().trim().min(1).max(MAX_ZONE_LABEL_LENGTH),
    zoneCount: z.number().int().min(2).max(MAX_ZONE_ANCHORS + 1),
    min: z.number().finite().nullable(),
    max: z.number().finite().nullable(),
  })
  .strict();

export type CustomZoneTarget = z.infer<typeof customZoneTargetSchema>;

/** Build a workout target from one saved zone band. */
export function customZoneTargetFromSet(
  set: Pick<StreamZoneSet, "id" | "name" | "stream" | "anchors" | "zoneNames">,
  zoneIndex: number,
): CustomZoneTarget {
  const band = zoneBandAt(set, zoneIndex);
  return {
    type: "custom_zone",
    setId: set.id.slice(0, 64),
    setName: set.name.trim().slice(0, MAX_ZONE_NAME_LENGTH) || "Zone set",
    stream: set.stream,
    zoneIndex: band.index,
    zoneName:
      band.name.trim().slice(0, MAX_ZONE_LABEL_LENGTH) ||
      defaultZoneName(band.index),
    zoneCount: zoneCount(set),
    min: band.min,
    max: band.max,
  };
}

export function serializeCustomZoneTarget(target: CustomZoneTarget): string {
  return JSON.stringify(target);
}

/** Read a target saved on a workout form. Invalid values return null. */
export function parseCustomZoneTarget(
  raw: string | null | undefined,
): CustomZoneTarget | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 600) return null;
  try {
    const parsed = customZoneTargetSchema.safeParse(JSON.parse(trimmed) as unknown);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Workout prescription text, for example "Z3 250–280 W". */
export function customZoneTargetLabel(
  target: Pick<CustomZoneTarget, "zoneIndex" | "stream" | "min" | "max">,
  unitSystem: UnitSystem = "metric",
): string {
  return `Z${target.zoneIndex + 1} ${formatZoneRange(target.stream, target.min, target.max, unitSystem)}`;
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
 * Time spent in each zone for values in the stream's anchor units (use
 * streamValuesForSet to prepare them). Each sample counts for the gap to the
 * next time sample (1 second when no time axis exists), capped at 30 seconds
 * so dropouts do not inflate one zone. Null samples are skipped.
 */
export function computeZoneTime(
  values: ReadonlyArray<number | null>,
  timeSeconds: ReadonlyArray<number | null> | null | undefined,
  set: Pick<StreamZoneSet, "anchors" | "zoneNames" | "stream">,
): ZoneTimeSummary {
  const count = zoneCount(set);
  const seconds = new Array<number>(count).fill(0);
  const length = Math.min(values.length, timeSeconds ? timeSeconds.length : values.length);
  let previousStep = 1;
  for (let index = 0; index < length; index += 1) {
    const raw = values[index];
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    const step = stepSeconds(timeSeconds, index, length, previousStep);
    if (timeSeconds) previousStep = step;
    const zoneIndex = zoneIndexForValue(set, raw);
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
