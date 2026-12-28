import { z } from "zod";
import type { ActivityStreams } from "@/lib/intervals/types";

/**
 * CSV stream data for activities: parse a CSV of time, power, heart rate and
 * other streams, then merge it into the activity's existing samples or replace
 * the streams. Overrides stay on this device in localStorage.
 */

export const STREAM_CSV_KEYS = [
  "time",
  "distance",
  "watts",
  "heartrate",
  "speed",
  "cadence",
  "altitude",
  "temp",
  "latitude",
  "longitude",
] as const;
export type CsvStreamKey = (typeof STREAM_CSV_KEYS)[number];
export type CsvStreamMode = "merge" | "replace";

export const MAX_CSV_TEXT_LENGTH = 2_000_000;
export const MAX_CSV_ROWS = 50_000;
const MAX_DETAILED_WARNINGS = 12;
const MAX_STORED_SAMPLES = 100_000;
export const STREAM_OVERRIDES_STORAGE_KEY = "splitline:stream-overrides:v1";
export const STREAM_OVERRIDE_EVENT = "splitline:stream-overrides-changed";
export const STREAM_OVERRIDES_MAX = 20;

export const STREAM_CSV_FIELDS: readonly {
  key: CsvStreamKey;
  label: string;
  unit: string;
}[] = [
  { key: "time", label: "Time", unit: "s" },
  { key: "distance", label: "Distance", unit: "m" },
  { key: "watts", label: "Power", unit: "W" },
  { key: "heartrate", label: "Heart rate", unit: "bpm" },
  { key: "speed", label: "Speed", unit: "m/s" },
  { key: "cadence", label: "Cadence", unit: "rpm" },
  { key: "altitude", label: "Altitude", unit: "m" },
  { key: "temp", label: "Temperature", unit: "°C" },
  { key: "latitude", label: "Latitude", unit: "°" },
  { key: "longitude", label: "Longitude", unit: "°" },
];

const FIELD_LABELS: Record<CsvStreamKey, string> = Object.fromEntries(
  STREAM_CSV_FIELDS.map((field) => [field.key, field.label]),
) as Record<CsvStreamKey, string>;

const NULLABLE_KEYS = [
  "distance",
  "watts",
  "heartrate",
  "speed",
  "cadence",
  "altitude",
  "temp",
  "latitude",
  "longitude",
] as const;

const HEADER_ALIASES: Record<string, CsvStreamKey> = {
  t: "time",
  time: "time",
  time_s: "time",
  time_sec: "time",
  sec: "time",
  secs: "time",
  second: "time",
  seconds: "time",
  elapsed: "time",
  elapsed_s: "time",
  elapsed_time: "time",
  elapsed_seconds: "time",
  distance: "distance",
  distance_m: "distance",
  distance_meters: "distance",
  dist: "distance",
  dist_m: "distance",
  meters: "distance",
  metres: "distance",
  watts: "watts",
  power: "watts",
  power_w: "watts",
  pwr: "watts",
  w: "watts",
  heartrate: "heartrate",
  heart_rate: "heartrate",
  heart_rate_bpm: "heartrate",
  hr: "heartrate",
  hr_bpm: "heartrate",
  bpm: "heartrate",
  cadence: "cadence",
  cadence_rpm: "cadence",
  cad: "cadence",
  rpm: "cadence",
  speed: "speed",
  speed_mps: "speed",
  speed_m_s: "speed",
  velocity: "speed",
  velocity_mps: "speed",
  altitude: "altitude",
  altitude_m: "altitude",
  elevation: "altitude",
  elevation_m: "altitude",
  elev: "altitude",
  alt: "altitude",
  temp: "temp",
  temp_c: "temp",
  temperature: "temp",
  temperature_c: "temp",
  latitude: "latitude",
  lat: "latitude",
  latitude_deg: "latitude",
  longitude: "longitude",
  lng: "longitude",
  lon: "longitude",
  long: "longitude",
  longitude_deg: "longitude",
};

export type ParsedCsvRow = Partial<Record<CsvStreamKey, number | null>>;

export type ParsedStreamCsv = {
  rows: ParsedCsvRow[];
  /** Stream keys present in the header, in header order. */
  columns: CsvStreamKey[];
  /** Header labels for each stream key, keyed by stream. */
  headers: Partial<Record<CsvStreamKey, string>>;
  rowCount: number;
  warnings: string[];
  delimiter: string;
};

export type StreamCsvParseResult =
  | { ok: true; data: ParsedStreamCsv }
  | { ok: false; error: string; warnings: string[] };

function normalizeHeader(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** Detect comma, semicolon, or tab from the first non-empty line. */
export function detectCsvDelimiter(text: string): string {
  const candidates = [",", ";", "\t"] as const;
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let inQuotes = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (char === '"') {
      if (inQuotes && text[index + 1] === '"') index += 1;
      else inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    if (char === "\n" || char === "\r") break;
    if (char in counts) counts[char] = (counts[char] ?? 0) + 1;
  }
  let best: string = ",";
  let bestCount = 0;
  for (const candidate of candidates) {
    const count = counts[candidate] ?? 0;
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

/** Split delimited text into cells, honoring quotes and escaped quotes. */
export function splitCsvCells(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell === "") {
      inQuotes = true;
      continue;
    }
    if (char === delimiter) {
      row.push(cell);
      cell = "";
      continue;
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
      continue;
    }
    cell += char;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function clip(value: string, max = 24): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Write one sample into a nullable stream array (never the time axis). */
function setNullableField(
  streams: ActivityStreams,
  key: CsvStreamKey,
  index: number,
  value: number,
) {
  if (key === "time") return;
  streams[key][index] = value;
}

function parseCellValue(
  key: CsvStreamKey,
  raw: string,
): { value: number | null; problem: string | null } {
  const trimmed = raw.trim();
  if (trimmed === "") return { value: null, problem: null };
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) {
    return { value: null, problem: "is not a number" };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value)) {
    return { value: null, problem: "is not a finite number" };
  }
  if (key === "latitude" && Math.abs(value) > 90) {
    return { value: null, problem: "is outside -90 to 90" };
  }
  if (key === "longitude" && Math.abs(value) > 180) {
    return { value: null, problem: "is outside -180 to 180" };
  }
  if (key === "time" && value < 0) {
    return { value: null, problem: "is a negative time" };
  }
  if (key === "distance" && value < 0) {
    return { value: null, problem: "is a negative distance" };
  }
  return { value, problem: null };
}

/**
 * Parse a CSV file of activity stream samples. Header aliases are matched
 * case-insensitively; unknown columns are ignored with a short warning.
 * Empty cells become null; invalid numbers become null with a warning.
 */
export function parseStreamCsv(text: string): StreamCsvParseResult {
  if (typeof text !== "string" || text.trim() === "") {
    return { ok: false, error: "The CSV file is empty.", warnings: [] };
  }
  if (text.length > MAX_CSV_TEXT_LENGTH) {
    return {
      ok: false,
      error: "The CSV file is too large. Keep it under 2 MB.",
      warnings: [],
    };
  }
  const clean = text.replace(/^\uFEFF/, "");
  const delimiter = detectCsvDelimiter(clean);
  const rawRows = splitCsvCells(clean, delimiter);
  const warnings: string[] = [];

  const headerIndex = rawRows.findIndex((row) =>
    row.some((cell) => cell.trim() !== ""),
  );
  if (headerIndex < 0) {
    return { ok: false, error: "The CSV file is empty.", warnings: [] };
  }
  const headerRow = rawRows[headerIndex]!;
  const mapped: Array<{ index: number; key: CsvStreamKey; header: string }> =
    [];
  const columns: CsvStreamKey[] = [];
  const headers: Partial<Record<CsvStreamKey, string>> = {};
  const unknownHeaders: string[] = [];
  const seen = new Set<CsvStreamKey>();

  headerRow.forEach((cell, index) => {
    const header = cell.trim();
    if (!header) return;
    const key = HEADER_ALIASES[normalizeHeader(header)];
    if (!key) {
      unknownHeaders.push(clip(header, 24));
      return;
    }
    if (seen.has(key)) {
      warnings.push(
        `More than one column maps to ${FIELD_LABELS[key].toLowerCase()}; using the first.`,
      );
      return;
    }
    seen.add(key);
    mapped.push({ index, key, header });
    columns.push(key);
    headers[key] = header;
  });

  if (mapped.length === 0) {
    return {
      ok: false,
      error:
        "No recognized stream columns found. Use headers such as time, watts, heartrate, cadence, speed, altitude, temp, distance, latitude, or longitude.",
      warnings: [],
    };
  }
  if (unknownHeaders.length > 0) {
    const shown = unknownHeaders.slice(0, 5).join(", ");
    const more =
      unknownHeaders.length > 5 ? ` and ${unknownHeaders.length - 5} more` : "";
    warnings.push(`Ignored unknown columns: ${shown}${more}.`);
  }

  const rows: ParsedCsvRow[] = [];
  let detailedWarnings = 0;
  let suppressedWarnings = 0;
  let raggedWarned = false;
  let dataRowsSeen = 0;

  function addWarning(message: string) {
    if (detailedWarnings < MAX_DETAILED_WARNINGS) {
      detailedWarnings += 1;
      warnings.push(message);
    } else {
      suppressedWarnings += 1;
    }
  }

  for (let index = headerIndex + 1; index < rawRows.length; index += 1) {
    const rawRow = rawRows[index]!;
    if (rawRow.every((cell) => cell.trim() === "")) continue;
    dataRowsSeen += 1;
    if (dataRowsSeen > MAX_CSV_ROWS) {
      return {
        ok: false,
        error: `The CSV has more than ${MAX_CSV_ROWS.toLocaleString("en-US")} rows. Split it into smaller files.`,
        warnings,
      };
    }
    if (
      !raggedWarned &&
      rawRow.length > headerRow.length &&
      rawRow.slice(headerRow.length).some((cell) => cell.trim() !== "")
    ) {
      raggedWarned = true;
      addWarning(
        "Some rows have more cells than the header; extra cells were ignored.",
      );
    }

    const row: ParsedCsvRow = {};
    let hasAnyCell = false;
    for (const column of mapped) {
      const rawCell = rawRow[column.index] ?? "";
      if (rawCell.trim() !== "") hasAnyCell = true;
      const parsed = parseCellValue(column.key, rawCell);
      if (parsed.problem) {
        addWarning(
          `Row ${index + 1}: "${column.header}" value "${clip(rawCell)}" ${parsed.problem}; left empty.`,
        );
      }
      row[column.key] = parsed.value;
    }
    if (hasAnyCell) rows.push(row);
  }

  if (suppressedWarnings > 0) {
    warnings.push(
      `And ${suppressedWarnings} more ${suppressedWarnings === 1 ? "row warning" : "row warnings"}.`,
    );
  }
  if (rows.length === 0) {
    return {
      ok: false,
      error: "The CSV has a header but no data rows.",
      warnings,
    };
  }

  return {
    ok: true,
    data: {
      rows,
      columns,
      headers,
      rowCount: rows.length,
      warnings,
      delimiter,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Applying CSV data to activity streams                                      */
/* -------------------------------------------------------------------------- */

function cloneNullable(
  values: readonly (number | null)[] | undefined,
  length: number,
): (number | null)[] {
  const result: (number | null)[] = new Array(length).fill(null);
  if (!values) return result;
  const count = Math.min(length, values.length);
  for (let index = 0; index < count; index += 1) {
    result[index] = finiteOrNull(values[index]);
  }
  return result;
}

function normalizeBaseStreams(streams: ActivityStreams): ActivityStreams {
  const length = Math.max(
    streams.time.length,
    ...NULLABLE_KEYS.map((key) => streams[key].length),
  );
  const time: number[] = [];
  for (let index = 0; index < length; index += 1) {
    const value = streams.time[index];
    if (typeof value === "number" && Number.isFinite(value)) {
      time.push(value);
    } else {
      const previous = time.length > 0 ? time[time.length - 1]! : index - 1;
      time.push(previous + 1);
    }
  }
  return {
    originalLength: streams.originalLength > 0 ? streams.originalLength : length,
    time,
    distance: cloneNullable(streams.distance, length),
    watts: cloneNullable(streams.watts, length),
    heartrate: cloneNullable(streams.heartrate, length),
    speed: cloneNullable(streams.speed, length),
    cadence: cloneNullable(streams.cadence, length),
    altitude: cloneNullable(streams.altitude, length),
    temp: cloneNullable(streams.temp, length),
    latitude: cloneNullable(streams.latitude, length),
    longitude: cloneNullable(streams.longitude, length),
  };
}

function emptyStreams(length: number): ActivityStreams {
  return {
    originalLength: length,
    time: Array.from({ length }, (_, index) => index),
    distance: new Array<number | null>(length).fill(null),
    watts: new Array<number | null>(length).fill(null),
    heartrate: new Array<number | null>(length).fill(null),
    speed: new Array<number | null>(length).fill(null),
    cadence: new Array<number | null>(length).fill(null),
    altitude: new Array<number | null>(length).fill(null),
    temp: new Array<number | null>(length).fill(null),
    latitude: new Array<number | null>(length).fill(null),
    longitude: new Array<number | null>(length).fill(null),
  };
}

function csvTimeSeries(rows: readonly ParsedCsvRow[]): number[] | null {
  const raw = rows.map((row) => finiteOrNull(row.time));
  if (!raw.some((value) => value !== null)) return null;
  const result = raw.map((value) => value ?? 0);
  const firstKnown = raw.findIndex((value) => value !== null);
  if (firstKnown > 0) {
    const anchor = raw[firstKnown]!;
    for (let index = 0; index < firstKnown; index += 1) {
      result[index] = round2(anchor - (firstKnown - index));
    }
  }
  let previous: number | null = null;
  for (let index = 0; index < raw.length; index += 1) {
    const value = raw[index];
    if (value !== null && value !== undefined) {
      previous = value;
      result[index] = value;
    } else if (previous !== null) {
      previous = round2(previous + 1);
      result[index] = previous;
    }
  }
  return result;
}

function medianPositive(values: readonly number[]): number | null {
  const positive = values.filter((value) => value > 0).sort((a, b) => a - b);
  if (positive.length === 0) return null;
  const middle = Math.floor(positive.length / 2);
  return positive.length % 2 === 1
    ? positive[middle]!
    : (positive[middle - 1]! + positive[middle]!) / 2;
}

export type ApplyStreamCsvResult = {
  streams: ActivityStreams;
  updatedFields: CsvStreamKey[];
  matchedSamples: number;
  warnings: string[];
};

/**
 * Apply parsed CSV rows to activity streams.
 * - merge: keep existing samples and overwrite the CSV's non-null values.
 *   When the CSV has a time column, rows align to the nearest existing sample
 *   within half a sample interval (at least 0.75 s); otherwise rows align by
 *   index.
 * - replace: build fresh streams from the CSV rows only.
 * When the activity has no streams, merge behaves like replace.
 */
export function applyCsvToStreams(
  streams: ActivityStreams | null,
  parsed: ParsedStreamCsv,
  options: { mode: CsvStreamMode },
): ApplyStreamCsvResult {
  const warnings: string[] = [];
  const rows = parsed.rows;
  if (rows.length === 0) {
    return {
      streams: streams ?? emptyStreams(0),
      updatedFields: [],
      matchedSamples: 0,
      warnings: ["The CSV has no data rows."],
    };
  }

  const presentFields = parsed.columns.filter((key) =>
    rows.some((row) => typeof row[key] === "number"),
  );

  if (options.mode === "replace" || !streams) {
    if (!streams && options.mode === "merge") {
      warnings.push(
        "This activity had no stream data, so the CSV was used as the new streams.",
      );
    }
    const timeSeries = csvTimeSeries(rows);
    const length = rows.length;
    const next: ActivityStreams = {
      originalLength: length,
      time: timeSeries ?? Array.from({ length }, (_, index) => index),
      distance: [],
      watts: [],
      heartrate: [],
      speed: [],
      cadence: [],
      altitude: [],
      temp: [],
      latitude: [],
      longitude: [],
    };
    for (const key of NULLABLE_KEYS) {
      next[key] = rows.map((row) => finiteOrNull(row[key]));
    }
    const updatedFields = presentFields.filter(
      (key) => key !== "time" || timeSeries !== null,
    );
    return {
      streams: next,
      updatedFields,
      matchedSamples: length,
      warnings,
    };
  }

  const base = normalizeBaseStreams(streams);
  const length = base.time.length;
  if (length === 0) {
    warnings.push("This activity has no existing samples to merge into.");
    return { streams: base, updatedFields: [], matchedSamples: 0, warnings };
  }

  const timedRows: Array<{ time: number; row: ParsedCsvRow }> = [];
  if (parsed.columns.includes("time")) {
    for (const row of rows) {
      const time = finiteOrNull(row.time);
      if (time !== null) timedRows.push({ time, row });
    }
    timedRows.sort((a, b) => a.time - b.time);
  }

  const applied = new Set<CsvStreamKey>();
  let matchedSamples = 0;

  if (timedRows.length > 0) {
    const diffs: number[] = [];
    for (let index = 1; index < length; index += 1) {
      const diff = base.time[index]! - base.time[index - 1]!;
      if (Number.isFinite(diff) && diff > 0) diffs.push(diff);
    }
    const median = medianPositive(diffs);
    // Half a sample interval keeps rows from bleeding into neighbours while
    // still allowing slightly rounded timestamps.
    const tolerance = Math.max(0.75, 0.5 * (median ?? 2));
    const fields = presentFields.filter((key) => key !== "time");

    for (let index = 0; index < length; index += 1) {
      const sampleTime = base.time[index]!;
      // Binary search for the first CSV row at or after the sample time.
      let low = 0;
      let high = timedRows.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (timedRows[middle]!.time < sampleTime) low = middle + 1;
        else high = middle;
      }
      let best: { time: number; row: ParsedCsvRow } | null = null;
      let bestGap = Number.POSITIVE_INFINITY;
      for (const candidateIndex of [low - 1, low]) {
        const candidate = timedRows[candidateIndex];
        if (!candidate) continue;
        const gap = Math.abs(candidate.time - sampleTime);
        if (gap <= tolerance && gap < bestGap) {
          best = candidate;
          bestGap = gap;
        }
      }
      if (!best) continue;
      let touched = false;
      for (const key of fields) {
        const value = finiteOrNull(best.row[key]);
        if (value === null) continue;
        setNullableField(base, key, index, value);
        applied.add(key);
        touched = true;
      }
      if (touched) matchedSamples += 1;
    }

    if (fields.length === 0) {
      warnings.push("The CSV has no numeric values to apply.");
    } else if (matchedSamples === 0) {
      warnings.push(
        "No CSV rows matched the activity's sample times. Check the time column, or use Replace streams.",
      );
    }
  } else {
    if (rows.length > length) {
      warnings.push(
        `${rows.length - length} CSV ${rows.length - length === 1 ? "row is" : "rows are"} beyond the activity's ${length} samples and were not used.`,
      );
    }
    const count = Math.min(rows.length, length);
    for (let index = 0; index < count; index += 1) {
      const row = rows[index]!;
      let touched = false;
      for (const key of presentFields) {
        const value = finiteOrNull(row[key]);
        if (value === null) continue;
        if (key === "time") continue;
        setNullableField(base, key, index, value);
        applied.add(key);
        touched = true;
      }
      if (touched) matchedSamples += 1;
    }
    if (matchedSamples === 0) {
      warnings.push("The CSV had no values that could be merged into this activity.");
    }
  }

  const updatedFields = parsed.columns.filter((key) => applied.has(key));
  return { streams: base, updatedFields, matchedSamples, warnings };
}

/* -------------------------------------------------------------------------- */
/* Summaries and storage                                                      */
/* -------------------------------------------------------------------------- */

export type StreamFieldSummary = {
  key: CsvStreamKey;
  label: string;
  unit: string;
  count: number;
};

/** Count the usable numeric samples in each stream field. */
export function summarizeStreams(streams: ActivityStreams | null): {
  samples: number;
  fields: StreamFieldSummary[];
} {
  if (!streams) return { samples: 0, fields: [] };
  const length = Math.max(
    streams.time.length,
    ...NULLABLE_KEYS.map((key) => streams[key].length),
  );
  const fields: StreamFieldSummary[] = STREAM_CSV_FIELDS.map((field) => {
    const values: readonly (number | null)[] =
      field.key === "time" ? streams.time : streams[field.key];
    let count = 0;
    for (const value of values) {
      if (typeof value === "number" && Number.isFinite(value)) count += 1;
    }
    return { key: field.key, label: field.label, unit: field.unit, count };
  });
  return { samples: length, fields };
}

/** Join field keys into plain words: "Power and heart rate". */
export function formatFieldList(keys: readonly CsvStreamKey[]): string {
  const labels = [...new Set(keys)].map(
    (key) => FIELD_LABELS[key]?.toLowerCase() ?? key,
  );
  if (labels.length === 0) return "no fields";
  if (labels.length === 1) return labels[0]!;
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}`;
}

export function formatSampleCount(count: number): string {
  return Math.round(count).toLocaleString("en-US");
}

export type StreamOverride = {
  activityId: string;
  fields: CsvStreamKey[];
  streams: ActivityStreams;
  updatedAt: string;
};

const finiteNumber = z.number().refine(Number.isFinite, "Not a finite number");
const nullableSeries = z
  .array(finiteNumber.nullable())
  .max(MAX_STORED_SAMPLES);

const streamsSchema = z.object({
  originalLength: z.number().int().min(0).max(MAX_STORED_SAMPLES),
  time: z.array(finiteNumber).max(MAX_STORED_SAMPLES),
  distance: nullableSeries,
  watts: nullableSeries,
  heartrate: nullableSeries,
  speed: nullableSeries,
  cadence: nullableSeries,
  altitude: nullableSeries,
  temp: nullableSeries,
  latitude: nullableSeries,
  longitude: nullableSeries,
});

const overrideSchema = z.object({
  activityId: z.string().min(1).max(128),
  fields: z.array(z.enum(STREAM_CSV_KEYS)).max(STREAM_CSV_KEYS.length),
  streams: streamsSchema,
  updatedAt: z.string().min(1).max(40),
});

const storeSchema = z.object({
  version: z.literal(1),
  entries: z.array(z.unknown()).max(200),
});

/** Parse saved overrides; bad entries are dropped and never thrown. */
export function parseStreamOverrides(raw: string | null): StreamOverride[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const store = storeSchema.safeParse(parsed);
  if (!store.success) return [];
  const entries: StreamOverride[] = [];
  const seen = new Set<string>();
  for (const item of store.data.entries) {
    const result = overrideSchema.safeParse(item);
    if (!result.success) continue;
    const entry = result.data as StreamOverride;
    if (seen.has(entry.activityId)) continue;
    seen.add(entry.activityId);
    entries.push(entry);
    if (entries.length >= STREAM_OVERRIDES_MAX) break;
  }
  return entries;
}

export function serializeStreamOverrides(
  entries: readonly StreamOverride[],
): string {
  return JSON.stringify({ version: 1, entries: entries.slice(0, STREAM_OVERRIDES_MAX) });
}

/** Add or replace one activity's override, newest first, capped. */
export function upsertStreamOverride(
  entries: readonly StreamOverride[],
  override: StreamOverride,
): StreamOverride[] {
  return [
    override,
    ...entries.filter((entry) => entry.activityId !== override.activityId),
  ].slice(0, STREAM_OVERRIDES_MAX);
}

export function removeStreamOverride(
  entries: readonly StreamOverride[],
  activityId: string,
): StreamOverride[] {
  return entries.filter((entry) => entry.activityId !== activityId);
}

/** Use the local override for an activity when one exists. */
export function resolveEffectiveStreams(
  baseStreams: ActivityStreams | null,
  override: StreamOverride | null | undefined,
): ActivityStreams | null {
  return override ? override.streams : baseStreams;
}

/** Plain one-line description of a saved override. */
export function describeStreamOverride(override: StreamOverride): string {
  const { samples } = summarizeStreams(override.streams);
  return `${formatFieldList(override.fields)} · ${formatSampleCount(samples)} ${samples === 1 ? "sample" : "samples"}`;
}
