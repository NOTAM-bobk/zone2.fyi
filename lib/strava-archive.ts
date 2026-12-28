import { z } from "zod";
import {
  ACTIVITY_VISIBILITIES,
  activityVisibilityLabel,
  type ActivityVisibility,
} from "@/lib/activity-visibility";
import { getSportGroup } from "@/lib/sports";

/**
 * Client-side helpers for importing a Strava data export (the ZIP with
 * activities.csv and activity files, or just activities.csv). The archive is
 * the athlete's own data, so it is kept on this device with the athlete's
 * chosen visibility instead of going through the Strava API rules.
 */

export const STRAVA_ARCHIVE_STORAGE_KEY = "splitline:strava-archive:v1";
export const MAX_ARCHIVE_ZIP_BYTES = 150 * 1024 * 1024;
export const MAX_ARCHIVE_CSV_BYTES = 25 * 1024 * 1024;
export const MAX_ARCHIVE_ENTRIES = 20_000;
export const MAX_ARCHIVE_ENTRY_BYTES = 40 * 1024 * 1024;
export const MAX_ARCHIVE_ACTIVITIES = 5_000;
export const MAX_ARCHIVE_NAME_LENGTH = 160;
export const MAX_ARCHIVE_ID_LENGTH = 128;

export const ARCHIVE_FILE_EXTENSIONS = [
  ".fit",
  ".fit.gz",
  ".gpx",
  ".gpx.gz",
  ".tcx",
  ".tcx.gz",
] as const;

export type ArchiveErrorCode =
  | "too_large"
  | "bad_zip"
  | "zip64"
  | "unsupported"
  | "too_many_entries"
  | "no_activities"
  | "invalid_file";

export class StravaArchiveError extends Error {
  code: ArchiveErrorCode;

  constructor(code: ArchiveErrorCode, message: string) {
    super(message);
    this.name = "StravaArchiveError";
    this.code = code;
  }
}

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

/** One activity read from activities.csv before it is saved. */
export type ParsedArchiveActivity = {
  id: string;
  name: string;
  sport: string;
  /** Display label from the archive, e.g. "Trail Run". */
  activityType: string | null;
  startedAt: string | null;
  /** Local start in YYYY-MM-DDTHH:mm:ss form when known. */
  startDateLocal: string | null;
  distanceMeters: number | null;
  movingTimeSeconds: number | null;
  elapsedTimeSeconds: number | null;
  averageHeartRate: number | null;
  maxHeartRate: number | null;
  relativeEffort: number | null;
  commute: boolean;
  description: string | null;
  privateNote: string | null;
  /** Path inside the export that holds the activity file, when listed. */
  filename: string | null;
};

export type StravaArchiveActivity = ParsedArchiveActivity & {
  visibility: ActivityVisibility;
  importedAt: string;
};

export type StravaArchiveState = {
  version: 1;
  activities: StravaArchiveActivity[];
  updatedAt: string;
};

export type ArchiveFileCandidate = {
  /** Zip entry metadata; call extractZipEntry when the file is uploaded. */
  entry: ZipEntryInfo;
  /** Archive activity that lists this file, when one matches. */
  activityId: string | null;
  /** File name shown to the athlete and sent to the upload route. */
  name: string;
  size: number;
};

export type ParsedStravaArchive = {
  activities: ParsedArchiveActivity[];
  /** Activity files found in the ZIP, ready for the upload route. */
  files: ArchiveFileCandidate[];
  matchedFileCount: number;
  warnings: string[];
  /** The original ZIP bytes, needed to extract activity files. */
  zipBytes: Uint8Array | null;
};

export const EMPTY_ARCHIVE_STATE: StravaArchiveState = {
  version: 1,
  activities: [],
  updatedAt: "",
};

/* -------------------------------------------------------------------------- */
/* ZIP reader (stored and deflate, no dependencies)                           */
/* -------------------------------------------------------------------------- */

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_MIN_BYTES = 22;
const MAX_EOCD_SEARCH = 22 + 0xffff;

export type ZipEntryInfo = {
  name: string;
  /** Normalized lower-case path with forward slashes. */
  path: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  /** Offset of the entry's compressed bytes in the archive. */
  dataOffset: number;
};

export type ZipDirectory = {
  entries: ZipEntryInfo[];
  warnings: string[];
};

function normalizeZipPath(raw: string): string | null {
  let path = raw.replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/^\/+/, "");
  path = path.replace(/\/{2,}/g, "/");
  if (!path || path.endsWith("/")) return null;
  const parts = path.split("/");
  if (parts.some((part) => part === ".." || part === ".")) return null;
  // Drop characters that are not safe in displayed file names.
  path = path.replace(/[\u0000-\u001f\u007f]/g, "");
  return path;
}

function findEndOfCentralDirectory(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const start = Math.max(0, bytes.byteLength - MAX_EOCD_SEARCH);
  for (let offset = bytes.byteLength - EOCD_MIN_BYTES; offset >= start; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) return offset;
  }
  return -1;
}

/**
 * Read the ZIP central directory without decompressing any entries. Returns
 * file entries only (folders are skipped) and never follows unsafe paths.
 */
export function readZipDirectory(bytes: Uint8Array): ZipDirectory {
  const warnings: string[] = [];
  if (bytes.byteLength > MAX_ARCHIVE_ZIP_BYTES) {
    throw new StravaArchiveError(
      "too_large",
      "This ZIP file is larger than 150 MB. Import only activities.csv or a smaller export.",
    );
  }
  if (bytes.byteLength < EOCD_MIN_BYTES) {
    throw new StravaArchiveError("bad_zip", "This file is not a valid ZIP archive.");
  }
  const eocd = findEndOfCentralDirectory(bytes);
  if (eocd < 0) {
    throw new StravaArchiveError("bad_zip", "This file is not a valid ZIP archive.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const diskNumber = view.getUint16(eocd + 4, true);
  const centralDisk = view.getUint16(eocd + 6, true);
  const entriesOnDisk = view.getUint16(eocd + 8, true);
  const totalEntries = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);

  if (
    totalEntries === 0xffff ||
    entriesOnDisk === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff
  ) {
    throw new StravaArchiveError(
      "zip64",
      "This ZIP64 archive is too large to open in the browser. Use a standard Strava export or import activities.csv only.",
    );
  }
  if (diskNumber !== 0 || centralDisk !== 0) {
    throw new StravaArchiveError(
      "unsupported",
      "Split ZIP archives are not supported. Use the single ZIP file from Strava.",
    );
  }
  if (totalEntries > MAX_ARCHIVE_ENTRIES) {
    throw new StravaArchiveError(
      "too_many_entries",
      "This ZIP file has too many entries to open in the browser. Import activities.csv only.",
    );
  }
  if (centralOffset + centralSize > bytes.byteLength) {
    throw new StravaArchiveError("bad_zip", "This ZIP archive is incomplete.");
  }

  const decoder = new TextDecoder("utf-8");
  const entries: ZipEntryInfo[] = [];
  let cursor = centralOffset;
  const centralEnd = centralOffset + centralSize;
  while (cursor + 46 <= centralEnd && cursor + 46 <= bytes.byteLength) {
    if (view.getUint32(cursor, true) !== CENTRAL_SIGNATURE) {
      warnings.push("The ZIP index ended early; some files were skipped.");
      break;
    }
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const next = cursor + 46 + nameLength + extraLength + commentLength;
    if (next > bytes.byteLength) {
      warnings.push("A ZIP entry header was cut short; some files were skipped.");
      break;
    }
    const rawName = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    cursor = next;

    const path = normalizeZipPath(rawName);
    if (!path) continue;
    if ((flags & 0x1) !== 0) {
      warnings.push(`Skipped password-protected file ${path}.`);
      continue;
    }
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localOffset === 0xffffffff
    ) {
      warnings.push(`Skipped ZIP64 file ${path}.`);
      continue;
    }
    if (method !== 0 && method !== 8) {
      warnings.push(`Skipped ${path} because its compression is not supported.`);
      continue;
    }
    if (uncompressedSize > MAX_ARCHIVE_ENTRY_BYTES) {
      warnings.push(`Skipped ${path} because it is larger than 40 MB.`);
      continue;
    }
    if (localOffset + 30 > bytes.byteLength) {
      warnings.push(`Skipped ${path} because its data is missing.`);
      continue;
    }
    if (view.getUint32(localOffset, true) !== LOCAL_SIGNATURE) {
      warnings.push(`Skipped ${path} because its local header is invalid.`);
      continue;
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    if (dataOffset + compressedSize > bytes.byteLength) {
      warnings.push(`Skipped ${path} because its data is incomplete.`);
      continue;
    }
    entries.push({
      name: path.split("/").pop() ?? path,
      path,
      method,
      compressedSize,
      uncompressedSize,
      dataOffset,
    });
  }
  return { entries, warnings };
}

/** Decompress one ZIP entry. Throws StravaArchiveError on unsupported data. */
export async function extractZipEntry(
  bytes: Uint8Array,
  entry: ZipEntryInfo,
  maxBytes = MAX_ARCHIVE_ENTRY_BYTES,
): Promise<Uint8Array> {
  if (entry.uncompressedSize > maxBytes) {
    throw new StravaArchiveError(
      "too_large",
      `${entry.name} is larger than the upload limit.`,
    );
  }
  const compressed = bytes.slice(
    entry.dataOffset,
    entry.dataOffset + entry.compressedSize,
  );
  if (entry.method === 0) {
    if (compressed.byteLength > maxBytes) {
      throw new StravaArchiveError("too_large", `${entry.name} is larger than the upload limit.`);
    }
    return compressed;
  }
  if (entry.method !== 8) {
    throw new StravaArchiveError(
      "unsupported",
      `Cannot open ${entry.name}: unsupported ZIP compression.`,
    );
  }
  let output: Uint8Array;
  try {
    const stream = new Blob([compressed])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"));
    output = new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    throw new StravaArchiveError("bad_zip", `Could not open ${entry.name} from the ZIP file.`);
  }
  if (output.byteLength > maxBytes) {
    throw new StravaArchiveError("too_large", `${entry.name} is larger than the upload limit.`);
  }
  return output;
}

/* -------------------------------------------------------------------------- */
/* CSV parsing                                                                */
/* -------------------------------------------------------------------------- */

/** Parse CSV text with quoted fields, escaped quotes, and embedded newlines. */
export function parseCsvText(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(input);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let fieldStarted = false;

  function endField() {
    row.push(field);
    field = "";
    fieldStarted = false;
  }
  function endRow() {
    endField();
    if (row.some((value) => value.trim().length > 0)) rows.push(row);
    row = [];
  }

  for (let index = 0; index < input.length; index += 1) {
    const char = input.charAt(index);
    if (inQuotes) {
      if (char === '"') {
        if (input.charAt(index + 1) === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else if (char === "\r") {
        // Normalize newlines inside quoted fields to a single line feed.
        if (input.charAt(index + 1) === "\n") index += 1;
        field += "\n";
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
    } else if (char === delimiter) {
      endField();
    } else if (char === "\n") {
      endRow();
    } else if (char === "\r") {
      if (input.charAt(index + 1) === "\n") index += 1;
      endRow();
    } else {
      field += char;
      fieldStarted = true;
    }
  }
  if (field.length > 0 || row.length > 0) endRow();
  return rows;
}

function detectDelimiter(text: string): string {
  let inQuotes = false;
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (char === '"') {
      if (inQuotes && text.charAt(index + 1) === '"') index += 1;
      else inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && (char === "\n" || char === "\r")) break;
    if (!inQuotes && char in counts) counts[char] = (counts[char] ?? 0) + 1;
  }
  let best = ",";
  let bestCount = 0;
  for (const [delimiter, count] of Object.entries(counts)) {
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

function normalizeHeader(value: string): string {
  return value
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/:$/, "");
}

/* -------------------------------------------------------------------------- */
/* activities.csv mapping                                                     */
/* -------------------------------------------------------------------------- */

type ArchiveField =
  | "id"
  | "date"
  | "name"
  | "type"
  | "description"
  | "elapsed"
  | "moving"
  | "distance"
  | "maxHeartRate"
  | "averageHeartRate"
  | "relativeEffort"
  | "commute"
  | "filename"
  | "privateNote";

const HEADER_ALIASES: Record<ArchiveField, readonly string[]> = {
  id: ["activity id", "id"],
  date: ["activity date", "date", "start date", "start time"],
  name: ["activity name", "name", "title"],
  type: ["activity type", "type", "sport", "sport type"],
  description: ["activity description", "description"],
  elapsed: ["elapsed time", "elapsed time (s)", "elapsed time (sec)", "time"],
  moving: ["moving time", "moving time (s)", "moving time (sec)"],
  distance: ["distance", "distance (m)", "distance (meters)", "distance meters"],
  maxHeartRate: ["max heart rate", "max hr", "max heart rate (bpm)"],
  averageHeartRate: ["average heart rate", "avg heart rate", "average hr", "avg hr"],
  relativeEffort: ["relative effort", "suffer score"],
  commute: ["commute"],
  filename: ["filename", "file name", "file"],
  privateNote: ["activity private note", "private note", "notes"],
};

function mapHeaders(headerRow: readonly string[]): Partial<Record<ArchiveField, number>> {
  const indexes = new Map<string, number>();
  headerRow.forEach((raw, index) => {
    const key = normalizeHeader(raw);
    if (key && !indexes.has(key)) indexes.set(key, index);
  });
  const result: Partial<Record<ArchiveField, number>> = {};
  for (const field of Object.keys(HEADER_ALIASES) as ArchiveField[]) {
    for (const alias of HEADER_ALIASES[field]) {
      const index = indexes.get(alias);
      if (index !== undefined) {
        result[field] = index;
        break;
      }
    }
  }
  return result;
}

/** Parse a Strava duration such as "1:02:03", "45:12", or seconds. */
export function parseArchiveDuration(value: string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const text = value.trim();
  if (!text) return null;
  if (text.includes(":")) {
    const parts = text.split(":").map((part) => Number(part.trim()));
    if (parts.some((part) => !Number.isFinite(part) || part < 0)) return null;
    if (parts.length === 3) {
      const [hours, minutes, seconds] = parts as [number, number, number];
      return Math.round(hours * 3_600 + minutes * 60 + seconds);
    }
    if (parts.length === 2) {
      const [minutes, seconds] = parts as [number, number];
      return Math.round(minutes * 60 + seconds);
    }
    if (parts.length === 4) {
      const [days, hours, minutes, seconds] = parts as [number, number, number, number];
      return Math.round(days * 86_400 + hours * 3_600 + minutes * 60 + seconds);
    }
    return null;
  }
  const numeric = Number(text.replace(/,/g, ""));
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  return Math.round(numeric);
}

function parseNumber(value: string | null | undefined, max = 1_000_000): number | null {
  if (value === null || value === undefined) return null;
  const text = value.trim().replace(/,/g, "");
  if (!text) return null;
  const numeric = Number(text);
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > max) return null;
  return numeric;
}

function parseBoolean(value: string | null | undefined): boolean {
  if (!value) return false;
  const text = value.trim().toLowerCase();
  return text === "true" || text === "1" || text === "yes" || text === "y";
}

function cleanText(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined) return null;
  const text = value.replace(/\u0000/g, "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function cleanMultilineText(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined) return null;
  const text = value.replace(/\u0000/g, "").trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

const SPORT_ALIASES: Record<string, string> = {
  run: "Run",
  trailrun: "TrailRun",
  virtualrun: "VirtualRun",
  ride: "Ride",
  virtualride: "VirtualRide",
  mountainbikeride: "MountainBikeRide",
  gravelride: "GravelRide",
  ebikeride: "EBikeRide",
  emountainbikeride: "EMountainBikeRide",
  velomobile: "Velomobile",
  swim: "Swim",
  walk: "Walk",
  hike: "Hike",
  weighttraining: "WeightTraining",
  workout: "Workout",
  highintensityintervaltraining: "Workout",
  crossfit: "Workout",
  yoga: "Yoga",
  pilates: "Pilates",
  rowing: "Rowing",
  kayaking: "Kayaking",
  canoeing: "Canoeing",
  standuppaddling: "StandUpPaddling",
  surfing: "Surfing",
  snowboard: "Snowboard",
  alpineski: "AlpineSki",
  backcountryski: "BackcountrySki",
  nordicski: "NordicSki",
  rollerski: "RollerSki",
  snowshoe: "Snowshoe",
  iceskate: "IceSkate",
  inlineskate: "InlineSkate",
  rockclimbing: "RockClimbing",
  golf: "Golf",
  tennis: "Tennis",
  badminton: "Badminton",
  squash: "Squash",
  racquetball: "Racquetball",
  tabletennis: "TableTennis",
  soccer: "Soccer",
  pickleball: "Pickleball",
  skateboard: "Skateboard",
  wheelchair: "Wheelchair",
  handcycle: "Handcycle",
  elliptical: "Elliptical",
  stairstepper: "StairStepper",
  sailing: "Sail",
  windsurf: "Windsurf",
  kitesurf: "Kitesurf",
};

/** Map a Strava activity type label to the app's sport type. */
export function normalizeStravaSport(value: string | null | undefined): string {
  const text = (value ?? "").trim();
  if (!text) return "Other";
  const key = text.toLowerCase().replace(/[^a-z]/g, "");
  return SPORT_ALIASES[key] ?? (text.length <= 40 ? text.replace(/\s+/g, " ") : "Other");
}

/** Parse a Strava export date into a UTC instant and a local date-time. */
export function parseArchiveDate(raw: string | null | undefined): {
  startedAt: string | null;
  startDateLocal: string | null;
} {
  const text = (raw ?? "").trim();
  if (!text) return { startedAt: null, startDateLocal: null };
  let candidate = text;
  if (/^\d{4}-\d{2}-\d{2} \d/.test(candidate)) {
    candidate = candidate.replace(" ", "T");
  }
  const parsed = Date.parse(candidate);
  if (!Number.isFinite(parsed)) return { startedAt: null, startDateLocal: null };
  const date = new Date(parsed);
  const pad = (value: number) => String(value).padStart(2, "0");
  const startDateLocal = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return { startedAt: date.toISOString(), startDateLocal };
}

export type ParsedActivitiesCsv = {
  activities: ParsedArchiveActivity[];
  warnings: string[];
  skipped: number;
};

function cell(row: readonly string[], index: number | undefined): string | null {
  if (index === undefined) return null;
  const value = row[index];
  return value === undefined ? null : value;
}

/** Parse the activities.csv from a Strava data export. */
export function parseStravaActivitiesCsv(text: string): ParsedActivitiesCsv {
  if (text.length > MAX_ARCHIVE_CSV_BYTES) {
    throw new StravaArchiveError(
      "too_large",
      "activities.csv is larger than 25 MB. Import the full Strava export ZIP instead.",
    );
  }
  const rows = parseCsvText(text);
  if (rows.length === 0) {
    throw new StravaArchiveError("no_activities", "This CSV file is empty.");
  }
  const header = rows[0]!;
  const columns = mapHeaders(header);
  if (
    columns.id === undefined &&
    (columns.date === undefined || columns.name === undefined)
  ) {
    throw new StravaArchiveError(
      "invalid_file",
      "This CSV does not look like a Strava activities export. Choose activities.csv from your Strava export ZIP.",
    );
  }

  const activities: ParsedArchiveActivity[] = [];
  const warnings: string[] = [];
  const seenIds = new Set<string>();
  let skipped = 0;
  const dataRows = rows.slice(1);

  for (let index = 0; index < dataRows.length; index += 1) {
    const row = dataRows[index]!;
    const rawId = cleanText(cell(row, columns.id), MAX_ARCHIVE_ID_LENGTH);
    const dateText = cell(row, columns.date);
    const rawName = cleanMultilineText(cell(row, columns.name), MAX_ARCHIVE_NAME_LENGTH);
    const rawType = cleanText(cell(row, columns.type), 60);
    if (!rawId && !dateText?.trim() && !rawName) {
      skipped += 1;
      continue;
    }
    const date = parseArchiveDate(dateText);
    if (!date.startedAt && !rawId && !rawName) {
      skipped += 1;
      continue;
    }
    let id = rawId;
    if (!id) {
      const seed = `${date.startedAt ?? dateText ?? ""}|${rawName ?? ""}|${rawType ?? ""}|${index}`;
      let hash = 2_166_136_261;
      for (let cursor = 0; cursor < seed.length; cursor += 1) {
        hash ^= seed.charCodeAt(cursor);
        hash = Math.imul(hash, 16_777_619);
      }
      id = `archive-${(hash >>> 0).toString(36)}-${index + 1}`;
    }
    if (seenIds.has(id)) {
      // A repeated export row: keep the first one.
      skipped += 1;
      continue;
    }
    seenIds.add(id);
    if (activities.length >= MAX_ARCHIVE_ACTIVITIES) {
      warnings.push(
        `Only the first ${MAX_ARCHIVE_ACTIVITIES.toLocaleString("en-US")} archive activities are imported.`,
      );
      break;
    }

    const distance = parseNumber(cell(row, columns.distance), 10_000_000);
    const elapsed = parseArchiveDuration(cell(row, columns.elapsed));
    const moving = parseArchiveDuration(cell(row, columns.moving));
    const maxHr = parseNumber(cell(row, columns.maxHeartRate), 300);
    const avgHr = parseNumber(cell(row, columns.averageHeartRate), 300);
    const effort = parseNumber(cell(row, columns.relativeEffort), 100_000);
    const filename = cleanText(cell(row, columns.filename), 300);

    activities.push({
      id,
      name: rawName ?? "Activity",
      sport: normalizeStravaSport(rawType),
      activityType: rawType,
      startedAt: date.startedAt,
      startDateLocal: date.startDateLocal,
      distanceMeters: distance === null ? null : Math.round(distance * 100) / 100,
      movingTimeSeconds: moving ?? elapsed,
      elapsedTimeSeconds: elapsed,
      averageHeartRate: avgHr === null ? null : Math.round(avgHr),
      maxHeartRate: maxHr === null ? null : Math.round(maxHr),
      relativeEffort: effort === null ? null : Math.round(effort),
      commute: parseBoolean(cell(row, columns.commute)),
      description: cleanMultilineText(cell(row, columns.description), 2_000),
      privateNote: cleanMultilineText(cell(row, columns.privateNote), 2_000),
      filename,
    });
  }

  return { activities, warnings, skipped };
}

/* -------------------------------------------------------------------------- */
/* ZIP archive import                                                         */
/* -------------------------------------------------------------------------- */

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8").decode(bytes);
}

/** True when a ZIP entry is an activity file the library can parse. */
export function isArchiveActivityFileName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return ARCHIVE_FILE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

function baseName(path: string): string {
  return path.replace(/\\/g, "/").split("/").pop() ?? path;
}

function normalizeMatchKey(value: string): string {
  return value
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "")
    .toLowerCase();
}

function matchActivityForFile(
  entry: ZipEntryInfo,
  activities: readonly ParsedArchiveActivity[],
): string | null {
  const pathKey = normalizeMatchKey(entry.path);
  const nameKey = entry.name.toLowerCase();
  for (const activity of activities) {
    if (!activity.filename) continue;
    const listed = normalizeMatchKey(activity.filename);
    if (listed === pathKey || listed === nameKey) return activity.id;
    if (normalizeMatchKey(baseName(activity.filename)) === nameKey) return activity.id;
  }
  // Fall back to a file named after the activity id, e.g. activities/123.fit.gz.
  const stem = entry.name
    .toLowerCase()
    .replace(/(\.fit|\.gpx|\.tcx)(\.gz)?$/, "");
  if (stem) {
    for (const activity of activities) {
      if (activity.id.toLowerCase() === stem) return activity.id;
    }
  }
  return null;
}

/** Open a Strava export ZIP and return its CSV activities and file entries. */
export async function parseStravaArchiveZip(bytes: Uint8Array): Promise<ParsedStravaArchive> {
  const directory = readZipDirectory(bytes);
  const warnings = [...directory.warnings];
  const csvEntry = directory.entries.find(
    (entry) => entry.path.toLowerCase() === "activities.csv" || entry.name.toLowerCase() === "activities.csv",
  );
  if (!csvEntry) {
    const otherCsv = directory.entries.find((entry) => entry.name.toLowerCase().endsWith(".csv"));
    if (!otherCsv) {
      throw new StravaArchiveError(
        "no_activities",
        "This ZIP file does not contain activities.csv. Choose the Strava export ZIP file.",
      );
    }
    warnings.push(`Using ${otherCsv.name} instead of activities.csv.`);
  }
  const chosenCsv = csvEntry ?? directory.entries.find((entry) => entry.name.toLowerCase().endsWith(".csv"))!;
  let csvBytes: Uint8Array;
  try {
    csvBytes = await extractZipEntry(bytes, chosenCsv, MAX_ARCHIVE_CSV_BYTES);
  } catch (error) {
    if (error instanceof StravaArchiveError) throw error;
    throw new StravaArchiveError("bad_zip", "Could not read activities.csv from the ZIP file.");
  }
  const parsedCsv = parseStravaActivitiesCsv(decodeUtf8(csvBytes));
  warnings.push(...parsedCsv.warnings);

  const files: ArchiveFileCandidate[] = [];
  let matchedFileCount = 0;
  for (const entry of directory.entries) {
    if (entry === chosenCsv) continue;
    if (!isArchiveActivityFileName(entry.name)) continue;
    const activityId = matchActivityForFile(entry, parsedCsv.activities);
    if (activityId) matchedFileCount += 1;
    files.push({
      entry,
      activityId,
      name: entry.name,
      size: entry.uncompressedSize,
    });
  }

  return {
    activities: parsedCsv.activities,
    files,
    matchedFileCount,
    warnings,
    zipBytes: bytes,
  };
}

/**
 * Open a chosen file: the Strava export ZIP or its activities.csv. A plain
 * CSV has no activity files to upload.
 */
export async function parseStravaArchiveFile(
  fileName: string,
  bytes: Uint8Array,
): Promise<ParsedStravaArchive> {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith(".zip")) {
    return parseStravaArchiveZip(bytes);
  }
  if (lower.endsWith(".csv")) {
    if (bytes.byteLength > MAX_ARCHIVE_CSV_BYTES) {
      throw new StravaArchiveError(
        "too_large",
        "activities.csv is larger than 25 MB. Import the full Strava export ZIP instead.",
      );
    }
    const parsed = parseStravaActivitiesCsv(decodeUtf8(bytes));
    return {
      activities: parsed.activities,
      files: [],
      matchedFileCount: 0,
      warnings: parsed.warnings,
      zipBytes: null,
    };
  }
  throw new StravaArchiveError(
    "unsupported",
    "Choose the Strava export ZIP file or its activities.csv file.",
  );
}

/** Extract one matched activity file from the ZIP for upload. */
export async function extractArchiveFile(
  archive: Pick<ParsedStravaArchive, "zipBytes">,
  candidate: ArchiveFileCandidate,
): Promise<Uint8Array> {
  if (!archive.zipBytes) {
    throw new StravaArchiveError("invalid_file", "This activity file is not available.");
  }
  return extractZipEntry(archive.zipBytes, candidate.entry);
}

/* -------------------------------------------------------------------------- */
/* Storage                                                                    */
/* -------------------------------------------------------------------------- */

const archiveActivitySchema = z
  .object({
    id: z.string().trim().min(1).max(MAX_ARCHIVE_ID_LENGTH),
    name: z.string().trim().min(1).max(MAX_ARCHIVE_NAME_LENGTH),
    sport: z.string().trim().min(1).max(60),
    activityType: z.string().trim().max(60).nullable(),
    startedAt: z.string().trim().max(40).nullable(),
    startDateLocal: z.string().trim().max(40).nullable(),
    distanceMeters: z.number().finite().min(0).max(10_000_000).nullable(),
    movingTimeSeconds: z.number().finite().min(0).max(10_000_000).nullable(),
    elapsedTimeSeconds: z.number().finite().min(0).max(10_000_000).nullable(),
    averageHeartRate: z.number().finite().min(0).max(300).nullable(),
    maxHeartRate: z.number().finite().min(0).max(300).nullable(),
    relativeEffort: z.number().finite().min(0).max(100_000).nullable(),
    commute: z.boolean(),
    description: z.string().max(2_000).nullable(),
    privateNote: z.string().max(2_000).nullable(),
    filename: z.string().max(300).nullable(),
    visibility: z.enum(ACTIVITY_VISIBILITIES),
    importedAt: z.string().trim().min(1).max(40),
  })
  .strict();

const archiveStateEnvelopeSchema = z.object({
  version: z.literal(1),
  activities: z.array(z.unknown()).max(MAX_ARCHIVE_ACTIVITIES * 2),
  updatedAt: z.string().max(40),
});

/** Read saved archive state. Bad rows are dropped and never throw. */
export function parseStravaArchiveState(raw: string | null): StravaArchiveState {
  if (!raw) return { ...EMPTY_ARCHIVE_STATE, activities: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...EMPTY_ARCHIVE_STATE, activities: [] };
  }
  const envelope = archiveStateEnvelopeSchema.safeParse(parsed);
  if (!envelope.success) return { ...EMPTY_ARCHIVE_STATE, activities: [] };
  const activities: StravaArchiveActivity[] = [];
  const seen = new Set<string>();
  for (const entry of envelope.data.activities) {
    const row = archiveActivitySchema.safeParse(entry);
    if (!row.success || seen.has(row.data.id)) continue;
    seen.add(row.data.id);
    activities.push(row.data);
    if (activities.length >= MAX_ARCHIVE_ACTIVITIES) break;
  }
  return {
    version: 1,
    activities: sortArchiveActivities(activities),
    updatedAt: envelope.data.updatedAt,
  };
}

export function serializeStravaArchiveState(state: StravaArchiveState): string {
  return JSON.stringify(state);
}

export function archiveActivitySortKey(activity: Pick<StravaArchiveActivity, "startedAt" | "startDateLocal" | "id">): string {
  return activity.startedAt ?? activity.startDateLocal ?? "";
}

/** Newest first. Activities without a date stay at the end in id order. */
export function sortArchiveActivities(
  activities: readonly StravaArchiveActivity[],
): StravaArchiveActivity[] {
  return [...activities].sort((a, b) => {
    const byDate = archiveActivitySortKey(b).localeCompare(archiveActivitySortKey(a));
    if (byDate !== 0) return byDate;
    return a.id.localeCompare(b.id);
  });
}

export type ArchiveMergeResult = {
  state: StravaArchiveState;
  added: number;
  updated: number;
  total: number;
};

/**
 * Merge newly parsed activities into the saved archive. Existing rows keep
 * their chosen visibility and import time; repeated imports update details.
 */
export function mergeArchiveActivities(
  state: StravaArchiveState,
  incoming: readonly ParsedArchiveActivity[],
  nowIso: string,
): ArchiveMergeResult {
  const byId = new Map<string, StravaArchiveActivity>();
  for (const activity of state.activities) byId.set(activity.id, activity);
  let added = 0;
  let updated = 0;
  for (const activity of incoming) {
    const existing = byId.get(activity.id);
    if (existing) {
      byId.set(activity.id, {
        ...activity,
        visibility: existing.visibility,
        importedAt: existing.importedAt,
      });
      updated += 1;
    } else {
      byId.set(activity.id, {
        ...activity,
        visibility: "self",
        importedAt: nowIso,
      });
      added += 1;
    }
  }
  const merged = sortArchiveActivities([...byId.values()]).slice(0, MAX_ARCHIVE_ACTIVITIES);
  return {
    state: { version: 1, activities: merged, updatedAt: nowIso },
    added,
    updated,
    total: merged.length,
  };
}

export function setArchiveVisibility(
  state: StravaArchiveState,
  activityId: string,
  visibility: ActivityVisibility,
  nowIso: string,
): StravaArchiveState {
  if (!ACTIVITY_VISIBILITIES.includes(visibility)) return state;
  let changed = false;
  const activities = state.activities.map((activity) => {
    if (activity.id !== activityId || activity.visibility === visibility) return activity;
    changed = true;
    return { ...activity, visibility };
  });
  return changed ? { version: 1, activities, updatedAt: nowIso } : state;
}

export function removeArchiveActivities(
  state: StravaArchiveState,
  ids: readonly string[],
  nowIso: string,
): StravaArchiveState {
  const remove = new Set(ids);
  const activities = state.activities.filter((activity) => !remove.has(activity.id));
  if (activities.length === state.activities.length) return state;
  return { version: 1, activities, updatedAt: nowIso };
}

export type ArchiveFilters = {
  search?: string;
  sportGroup?: string;
};

/** Filter archive rows by name or sport label and a sport group. */
export function filterArchiveActivities(
  activities: readonly StravaArchiveActivity[],
  filters: ArchiveFilters = {},
): StravaArchiveActivity[] {
  const query = (filters.search ?? "").trim().toLowerCase();
  const group = filters.sportGroup ?? "";
  return activities.filter((activity) => {
    if (group && getSportGroup(activity.sport) !== group) return false;
    if (!query) return true;
    const haystack = `${activity.name} ${activity.activityType ?? ""} ${activity.sport} ${activity.id}`.toLowerCase();
    return haystack.includes(query);
  });
}

/* -------------------------------------------------------------------------- */
/* Export                                                                     */
/* -------------------------------------------------------------------------- */

export const ARCHIVE_CSV_HEADERS = [
  "Activity ID",
  "Date",
  "Name",
  "Sport",
  "Distance (m)",
  "Moving time (s)",
  "Elapsed time (s)",
  "Average heart rate",
  "Max heart rate",
  "Relative effort",
  "Commute",
  "Visibility",
  "Source file",
] as const;

function csvField(value: string | number | boolean | null): string {
  if (value === null) return "";
  const text = String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** Build a CSV file for the imported archive rows (all chosen visibility). */
export function buildArchiveCsv(activities: readonly StravaArchiveActivity[]): string {
  const lines = [ARCHIVE_CSV_HEADERS.map((header) => csvField(header)).join(",")];
  for (const activity of activities) {
    lines.push(
      [
        csvField(activity.id),
        csvField(activity.startDateLocal ?? activity.startedAt),
        csvField(activity.name),
        csvField(activity.activityType ?? activity.sport),
        csvField(activity.distanceMeters),
        csvField(activity.movingTimeSeconds),
        csvField(activity.elapsedTimeSeconds),
        csvField(activity.averageHeartRate),
        csvField(activity.maxHeartRate),
        csvField(activity.relativeEffort),
        csvField(activity.commute ? "true" : "false"),
        csvField(activityVisibilityLabel(activity.visibility)),
        csvField(activity.filename),
      ].join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}

export function buildArchiveJson(activities: readonly StravaArchiveActivity[]): string {
  return `${JSON.stringify(
    {
      source: "strava-archive",
      exportedAt: new Date().toISOString(),
      count: activities.length,
      activities,
    },
    null,
    2,
  )}\n`;
}

export function archiveExportFilename(extension: "csv" | "json", now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `strava-archive-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.${extension}`;
}

/** True when the file name can be sent to `/api/activity-files`. */
export function isUploadableArchiveFileName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return ARCHIVE_FILE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}
