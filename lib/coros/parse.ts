/**
 * Parsers for COROS MCP tool text replies. COROS tools answer with compact
 * text (or JSON for a few tools), so each parser accepts both shapes and
 * returns plain typed records that never contain raw personal data.
 */

const EMPTY_TEXT = /^(?:null|undefined|none|n\/a|\[\]|\{\})$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const match = /-?\d+(?:\.\d+)?/.exec(value.replace(/,/g, "").trim());
    if (!match) return null;
    const parsed = Number(match[0]);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toText(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Decode a JSON reply, including a string that holds JSON encoded twice. */
function decodeJsonReply(raw: string): unknown {
  let text = raw.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  if (fence?.[1]) text = fence[1].trim();
  if (!/^[[{"]/.test(text)) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
  if (typeof parsed === "string") {
    const inner = parsed.trim();
    if (/^[[{]/.test(inner)) {
      try {
        return JSON.parse(inner) as unknown;
      } catch {
        return parsed;
      }
    }
    return parsed;
  }
  return parsed;
}

function findObjectArray(value: unknown, keys: readonly string[], depth = 0): unknown[] | null {
  if (depth > 3) return null;
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) return null;
  for (const key of keys) {
    const candidate = value[key];
    if (Array.isArray(candidate)) return candidate;
    if (isRecord(candidate)) {
      const nested = findObjectArray(candidate, keys, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

export function isCorosEmptyText(raw: string): boolean {
  const text = raw.trim();
  if (!text) return true;
  if (EMPTY_TEXT.test(text)) return true;
  return (
    /^no\s+(?:sport records?|data|records?|activities|workouts?|sleep|health)\b/i.test(text) ||
    /\(\s*0 records?\s*\)/i.test(text) ||
    /^data not available/i.test(text) ||
    /^not found\b/i.test(text)
  );
}

/** Parse a duration like "52:39", "1:02:03", "52m 39s", or "7h 57min". */
export function parseCorosDuration(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const text = raw.trim();
  if (!text) return null;
  const clock = /^(\d{1,3}):(\d{1,2})(?::(\d{1,2}))?$/.exec(text);
  if (clock) {
    const first = Number(clock[1]);
    const second = Number(clock[2]);
    const third = clock[3] !== undefined ? Number(clock[3]) : null;
    if (third !== null) return first * 3600 + second * 60 + third;
    return first * 60 + second;
  }
  const parts = [
    ...text.matchAll(
      /(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/gi,
    ),
  ];
  if (parts.length === 0) return null;
  let seconds = 0;
  for (const part of parts) {
    const value = Number(part[1]);
    const unit = (part[2] ?? "").toLowerCase();
    if (!Number.isFinite(value)) return null;
    if (unit.startsWith("h")) seconds += value * 3600;
    else if (unit.startsWith("s")) seconds += value;
    else seconds += value * 60;
  }
  return Math.round(seconds);
}

/** Parse a distance like "12.53 km" or "12530 m". */
export function parseCorosDistance(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const match = /(-?[\d.,]+)\s*(km|kilometers?|k|mi|miles?|m|meters?|metres?|yd|ft)\b/i.exec(raw);
  if (!match) {
    const plain = toNumber(raw);
    return plain !== null ? round(plain, 1) : null;
  }
  const value = Number((match[1] ?? "").replace(/,/g, ""));
  if (!Number.isFinite(value)) return null;
  const unit = (match[2] ?? "").toLowerCase();
  if (unit === "km" || unit.startsWith("kilo") || unit === "k") return round(value * 1000, 1);
  if (unit === "mi" || unit.startsWith("mile")) return round(value * 1609.344, 1);
  if (unit === "yd") return round(value * 0.9144, 1);
  if (unit === "ft") return round(value * 0.3048, 1);
  return round(value, 1);
}

/** Parse a pace like "4:12 /km", "5:30 /mi", or "4:40" into seconds per km. */
export function parseCorosPace(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const text = raw.trim();
  const clock = /(\d{1,2}):([0-5]\d)/.exec(text);
  if (!clock) {
    const decimal = /(\d+(?:\.\d+)?)\s*(?:\/\s*(?:km|mi)|min)/i.exec(text);
    if (!decimal) return null;
    const minutes = Number(decimal[1]);
    if (!Number.isFinite(minutes) || minutes <= 0) return null;
    return round(minutes * 60, 0);
  }
  let seconds = Number(clock[1]) * 60 + Number(clock[2]);
  if (/\/\s*mi\b|per\s*mi\b/i.test(text)) seconds *= 1.609344;
  else if (/\/\s*100\s*m\b/i.test(text)) seconds *= 10;
  if (seconds <= 0) return null;
  return Math.round(seconds);
}

function dateKeyFromTimestamp(timestamp: number | null): string | null {
  if (timestamp === null) return null;
  let ms = timestamp * 1000;
  if (timestamp > 1e14) ms = timestamp;
  else if (timestamp < 1e11) ms = timestamp * 1000;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function normalizeDateKey(value: string): string | null {
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  return null;
}

/* -------------------------------------------------------------------------- */
/* Sport records                                                              */
/* -------------------------------------------------------------------------- */

export type CorosSportRecord = {
  labelId: string;
  sportType: number;
  sportLabel: string | null;
  date: string;
  startTimestamp: number | null;
  endTimestamp: number | null;
  durationSeconds: number;
  distanceMeters: number;
  averagePaceSecPerKm: number | null;
  averageHeartrate: number | null;
  calories: number | null;
  location: string | null;
  latitude: number | null;
  longitude: number | null;
};

function recordFromJson(item: unknown): CorosSportRecord | null {
  if (!isRecord(item)) return null;
  const labelId = toText(item.labelId ?? item.label_id ?? item.labelID ?? item.id);
  if (!labelId || !/^\d{1,22}$/.test(labelId)) return null;
  const sportType =
    toNumber(
      item.sportType ?? item.sportTypeCode ?? item.sport_type ?? item.sport_type_code,
    ) ?? 0;
  const startTimestamp = toNumber(
    item.startTimestamp ?? item.startTime ?? item.start_time ?? item.startTimestampSec,
  );
  const endTimestamp = toNumber(
    item.endTimestamp ?? item.endTime ?? item.end_time ?? item.endTimestampSec,
  );
  const rawDate = toText(item.date ?? item.startDate ?? item.start_date ?? item.happenDay);
  let date = rawDate ? normalizeDateKey(rawDate) : null;
  if (!date && startTimestamp !== null) {
    date = dateKeyFromTimestamp(startTimestamp > 1e12 ? startTimestamp / 1000 : startTimestamp);
  }
  if (!date) return null;
  const durationSeconds =
    parseCorosDuration(toText(item.duration ?? item.workoutTime ?? item.totalTime)) ??
    toNumber(item.durationSeconds ?? item.duration_seconds ?? item.totalTimeSeconds) ??
    0;
  const distanceMeters =
    parseCorosDistance(toText(item.distance ?? item.totalDistance ?? item.distanceText)) ??
    toNumber(item.distanceMeters ?? item.distance_meters ?? item.totalDistanceMeters) ??
    0;
  const pace =
    parseCorosPace(toText(item.avgPace ?? item.averagePace ?? item.avg_pace)) ??
    toNumber(item.averagePaceSecPerKm);
  const latitude = toNumber(
    item.startLat ?? item.startLatitude ?? item.latitude ?? item.start_lat,
  );
  const longitude = toNumber(
    item.startLng ?? item.startLongitude ?? item.longitude ?? item.start_lng,
  );
  return {
    labelId,
    sportType,
    sportLabel: toText(item.sportLabel ?? item.sportName ?? item.sport_label),
    date,
    startTimestamp: startTimestamp !== null ? Math.round(startTimestamp) : null,
    endTimestamp: endTimestamp !== null ? Math.round(endTimestamp) : null,
    durationSeconds: Math.round(durationSeconds),
    distanceMeters,
    averagePaceSecPerKm: pace,
    averageHeartrate: toNumber(
      item.avgHr ?? item.averageHeartRate ?? item.avgHeartRate ?? item.averageHeartrate,
    ),
    calories: toNumber(item.calories ?? item.totalCalories ?? item.calorie),
    location: toText(item.location ?? item.address ?? item.locationName),
    latitude,
    longitude,
  };
}

function recordFromBlock(block: string): CorosSportRecord | null {
  const headerMatch = /^\s*\d{1,4}\.\s*(.+?)\s*$/m.exec(block);
  const header = headerMatch?.[1]?.trim() ?? "";
  let sportLabel: string | null = null;
  let date: string | null = null;
  let headerSportType: number | null = null;
  if (header) {
    const labelled = /^(.+?)\s*(?:—|–|\s-\s)\s*(\d{4}-\d{2}-\d{2})\b/.exec(header);
    if (labelled) {
      sportLabel = labelled[1]?.trim() ?? null;
      date = labelled[2] ?? null;
    }
    const code = /(?:sport\s*\(|sporttype\s*[:=]\s*)(\d{2,5})/i.exec(header);
    if (code) headerSportType = Number(code[1]);
    if (sportLabel && /^sport\b/i.test(sportLabel)) sportLabel = null;
  }
  const labelId = /LabelId:\s*(\d{1,22})/i.exec(block)?.[1] ?? null;
  if (!labelId) return null;
  const startTimestamp = toNumber(
    /startTimestamp\s*=\s*(\d{9,14})/i.exec(block)?.[1],
  );
  const endTimestamp = toNumber(/endTimestamp\s*=\s*(\d{9,14})/i.exec(block)?.[1]);
  const sportType =
    toNumber(/SportType(?:Code)?:\s*(\d{1,5})/i.exec(block)?.[1]) ??
    headerSportType ??
    0;
  if (!date) {
    const rawDate = /Date:\s*(\d{4}-\d{2}-\d{2})/i.exec(block)?.[1] ?? null;
    date = rawDate ?? dateKeyFromTimestamp(startTimestamp);
  }
  if (!date) return null;
  const durationRaw =
    /Duration:\s*([0-9:.]+(?:\s*[hms][a-z]*)?(?:\s*\d+\s*(?:m|min|mins|s|sec|secs)\b)?)/i.exec(
      block,
    )?.[1] ?? null;
  const durationSeconds = parseCorosDuration(durationRaw) ?? 0;
  const distanceRaw =
    /Distance:\s*([\d.,]+\s*(?:km|mi|m|yd|ft)\b)/i.exec(block)?.[1] ?? null;
  const distanceMeters = parseCorosDistance(distanceRaw) ?? 0;
  const paceRaw =
    /(?:Average|Avg)\s*Pace:\s*([0-9:.]+(?:\s*\/\s*(?:km|mi|100\s*m))?)/i.exec(block)?.[1] ??
    null;
  const coords =
    /Start Coordinates:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i.exec(block);
  return {
    labelId,
    sportType,
    sportLabel,
    date,
    startTimestamp: startTimestamp !== null ? Math.round(startTimestamp) : null,
    endTimestamp: endTimestamp !== null ? Math.round(endTimestamp) : null,
    durationSeconds: Math.round(durationSeconds),
    distanceMeters,
    averagePaceSecPerKm: parseCorosPace(paceRaw),
    averageHeartrate: toNumber(
      /(?:Avg(?:erage)?\s*(?:Heart Rate|HR)):\s*(\d{2,3})\s*bpm/i.exec(block)?.[1],
    ),
    calories: toNumber(/Calories:\s*([\d,.]+)\s*kcal/i.exec(block)?.[1]),
    location: toText(/Location:\s*([^\n|]+)/i.exec(block)?.[1] ?? null),
    latitude: toNumber(coords?.[1]),
    longitude: toNumber(coords?.[2]),
  };
}

/** Parse the reply of querySportRecords into activity records. */
export function parseCorosSportRecords(raw: string): CorosSportRecord[] {
  const text = raw.trim();
  if (!text || isCorosEmptyText(text)) return [];
  const json = decodeJsonReply(text);
  if (json !== undefined) {
    const list = findObjectArray(json, [
      "records",
      "sportRecords",
      "sport_records",
      "activities",
      "data",
      "list",
      "items",
      "result",
    ]);
    if (!list) return [];
    const seen = new Set<string>();
    const records: CorosSportRecord[] = [];
    for (const item of list) {
      const record = recordFromJson(item);
      if (!record || seen.has(record.labelId)) continue;
      seen.add(record.labelId);
      records.push(record);
    }
    return records;
  }
  const headerPattern = /^\s*\d{1,4}\.\s+\S/gm;
  const starts: number[] = [];
  for (const match of text.matchAll(headerPattern)) {
    if (match.index !== undefined) starts.push(match.index);
  }
  const blocks: string[] = [];
  if (starts.length === 0) {
    // Some replies list records without numbers.
    if (/LabelId:/i.test(text)) blocks.push(text);
  } else {
    for (let index = 0; index < starts.length; index += 1) {
      const start = starts[index]!;
      const end = starts[index + 1] ?? text.length;
      blocks.push(text.slice(start, end));
    }
  }
  const seen = new Set<string>();
  const records: CorosSportRecord[] = [];
  for (const block of blocks) {
    const record = recordFromBlock(block);
    if (!record || seen.has(record.labelId)) continue;
    seen.add(record.labelId);
    records.push(record);
  }
  return records;
}

/* -------------------------------------------------------------------------- */
/* Activity summary                                                           */
/* -------------------------------------------------------------------------- */

export type CorosActivitySummary = {
  durationSeconds: number | null;
  distanceMeters: number | null;
  averagePaceSecPerKm: number | null;
  averageHeartrate: number | null;
  maxHeartrate: number | null;
  calories: number | null;
  elevationGainMeters: number | null;
  averageCadence: number | null;
  averagePower: number | null;
  trainingLoad: number | null;
  deviceName: string | null;
  location: string | null;
  title: string | null;
  weatherTempC: number | null;
};

const EMPTY_SUMMARY: CorosActivitySummary = {
  durationSeconds: null,
  distanceMeters: null,
  averagePaceSecPerKm: null,
  averageHeartrate: null,
  maxHeartrate: null,
  calories: null,
  elevationGainMeters: null,
  averageCadence: null,
  averagePower: null,
  trainingLoad: null,
  deviceName: null,
  location: null,
  title: null,
  weatherTempC: null,
};

/** Parse the reply of queryActivitySummary (or queryActivityDetail). */
export function parseCorosActivitySummary(raw: string): CorosActivitySummary {
  const text = raw.trim();
  const summary: CorosActivitySummary = { ...EMPTY_SUMMARY };
  if (!text || isCorosEmptyText(text)) return summary;

  const json = decodeJsonReply(text);
  if (isRecord(json)) {
    summary.durationSeconds =
      parseCorosDuration(
        toText(json.workoutTime ?? json.duration ?? json.totalTime ?? json.workout_time),
      ) ?? toNumber(json.durationSeconds ?? json.duration_seconds ?? json.totalTimeSeconds);
    summary.distanceMeters =
      parseCorosDistance(toText(json.distance ?? json.totalDistance ?? json.distanceText)) ??
      toNumber(json.distanceMeters ?? json.distance_meters);
    summary.averagePaceSecPerKm =
      parseCorosPace(toText(json.avgPace ?? json.averagePace ?? json.avg_pace)) ??
      toNumber(json.averagePaceSecPerKm);
    summary.averageHeartrate = toNumber(
      json.avgHr ?? json.averageHeartRate ?? json.avgHeartRate ?? json.averageHeartrate,
    );
    summary.maxHeartrate = toNumber(json.maxHr ?? json.maxHeartRate ?? json.max_hr);
    summary.calories = toNumber(json.calories ?? json.totalCalories ?? json.calorie);
    summary.elevationGainMeters = toNumber(
      json.totalAscent ?? json.elevGain ?? json.elevationGain ?? json.totalElevationGain,
    );
    summary.averageCadence = toNumber(json.avgCadence ?? json.averageCadence);
    summary.averagePower = toNumber(json.avgPower ?? json.averagePower);
    summary.trainingLoad = toNumber(json.trainingLoad ?? json.training_load);
    summary.deviceName = toText(json.deviceName ?? json.device_name ?? json.device);
    summary.location = toText(json.location ?? json.address);
    summary.title = toText(json.title ?? json.name ?? json.workoutName);
    summary.weatherTempC = toNumber(json.temperature ?? json.weatherTemp ?? json.weather);
    // Detail replies may wrap the summary in a nested object.
    if (summary.durationSeconds === null && isRecord(json.summary)) {
      const nested = parseCorosActivitySummary(JSON.stringify(json.summary));
      return mergeSummary(nested, summary);
    }
  }

  const num = (pattern: RegExp): number | null => {
    const match = pattern.exec(text);
    return match ? toNumber(match[1]) : null;
  };
  const durationRaw =
    /(?:Workout Time|Total Time|Duration)\s*:\s*([0-9:.]+(?:\s*[hms][a-z]*)?(?:\s*\d+\s*(?:m|min|mins|s|sec|secs)\b)?)/i.exec(
      text,
    )?.[1] ?? null;
  summary.durationSeconds ??= parseCorosDuration(durationRaw);
  if (summary.distanceMeters === null) {
    const distanceRaw =
      /Distance\s*:\s*([\d.,]+\s*(?:km|mi|m|yd|ft)\b)/i.exec(text)?.[1] ?? null;
    summary.distanceMeters = parseCorosDistance(distanceRaw);
  }
  summary.averagePaceSecPerKm ??= parseCorosPace(
    /(?:Average|Avg)\s*Pace\s*:\s*([0-9:.]+(?:\s*\/\s*(?:km|mi|100\s*m))?)/i.exec(
      text,
    )?.[1] ?? null,
  );
  summary.averageHeartrate ??= num(
    /(?:Average|Avg)\s*(?:Heart Rate|HR)\s*:\s*(\d{2,3})\s*bpm/i,
  );
  summary.maxHeartrate ??= num(/Max(?:imum)?\s*(?:Heart Rate|HR)\s*:\s*(\d{2,3})\s*bpm/i);
  summary.calories ??= num(/Calories\s*:\s*([\d,.]+)\s*kcal/i);
  summary.elevationGainMeters ??= num(
    /(?:Total Ascent|Elevation Gain|Total Elevation Gain|Ascent)\s*:\s*([\d,.]+)\s*m\b/i,
  );
  summary.averageCadence ??= num(
    /(?:Average|Avg)\s*Cadence\s*:\s*([\d.]+)\s*(?:spm|rpm|steps\/min)?/i,
  );
  summary.averagePower ??= num(/(?:Average|Avg)\s*Power\s*:\s*([\d.]+)\s*W\b/i);
  summary.trainingLoad ??= num(/Training Load\s*:\s*([\d.]+)/i);
  summary.deviceName ??=
    toText(/(?:Device(?: Name)?|Recorded (?:with|on))\s*:\s*([^\n|]+)/i.exec(text)?.[1] ?? null);
  summary.location ??=
    toText(/(?:Location|Route)\s*:\s*([^\n|]+)/i.exec(text)?.[1] ?? null);
  summary.title ??= toText(/^(?:Title|Workout Name|Activity Name)\s*:\s*([^\n|]+)/im.exec(text)?.[1] ?? null);
  summary.weatherTempC ??= num(/(?:Weather|Temperature)\s*:\s*(-?[\d.]+)\s*°?\s*C/i);
  return summary;
}

function mergeSummary(
  base: CorosActivitySummary,
  override: CorosActivitySummary,
): CorosActivitySummary {
  const merged = { ...base };
  for (const key of Object.keys(merged) as (keyof CorosActivitySummary)[]) {
    const value = override[key];
    if (value !== null && value !== undefined) {
      (merged as Record<string, unknown>)[key] = value;
    }
  }
  return merged;
}

/* -------------------------------------------------------------------------- */
/* Laps                                                                       */
/* -------------------------------------------------------------------------- */

export type CorosLap = {
  index: number;
  distance: number;
  timeSeconds: number;
  avgHr: number | null;
  maxHr: number | null;
  avgPaceSecPerKm: number | null;
  avgCadence: number | null;
  avgPower: number | null;
  elevationGainMeters: number | null;
};

export type CorosLapGroup = {
  /** Raw distance values as returned (centimeters in current COROS replies). */
  laps: CorosLap[];
};

function lapFromJson(item: unknown, position: number): CorosLap | null {
  if (!isRecord(item)) return null;
  const distance = toNumber(item.distance ?? item.totalDistance ?? item.lapDistance);
  const timeSeconds =
    toNumber(
      item.time ??
        item.totalTime ??
        item.duration ??
        item.lapTime ??
        item.totalLength ??
        item.elapsedTime,
    ) ?? null;
  if (distance === null && timeSeconds === null) return null;
  return {
    index: toNumber(item.lapIndex ?? item.index ?? item.lap ?? item.lapNo) ?? position + 1,
    distance: distance ?? 0,
    timeSeconds: timeSeconds ?? 0,
    avgHr: toNumber(item.avgHr ?? item.averageHeartRate ?? item.avgHeartRate ?? item.avg_hr),
    maxHr: toNumber(item.maxHr ?? item.maxHeartRate ?? item.max_hr),
    avgPaceSecPerKm: toNumber(item.avgPace ?? item.averagePace ?? item.avg_pace),
    avgCadence: toNumber(item.avgCadence ?? item.averageCadence),
    avgPower: toNumber(item.avgPower ?? item.averagePower),
    elevationGainMeters: toNumber(
      item.elevGain ?? item.totalAscent ?? item.elevationGain ?? item.ascent,
    ),
  };
}

function looksLikeLap(item: unknown): boolean {
  if (!isRecord(item)) return false;
  return (
    "distance" in item ||
    "avgHr" in item ||
    "avgPace" in item ||
    "lapIndex" in item ||
    "time" in item ||
    "totalLength" in item
  );
}

function collectLapLists(value: unknown, depth = 0): unknown[][] {
  if (depth > 4) return [];
  const lists: unknown[][] = [];
  if (Array.isArray(value)) {
    if (value.length > 0 && value.every(looksLikeLap)) return [value];
    for (const item of value) lists.push(...collectLapLists(item, depth + 1));
    return lists;
  }
  if (!isRecord(value)) return lists;
  for (const key of ["lapGroups", "lapGroup", "laps", "lapList", "lapLists", "data", "list", "items"]) {
    if (key in value) lists.push(...collectLapLists(value[key], depth + 1));
  }
  if (lists.length === 0 && looksLikeLap(value)) return [[value]];
  return lists;
}

/** Parse the reply of queryActivityLapData into lap groups. */
export function parseCorosLapData(raw: string): CorosLapGroup[] {
  const text = raw.trim();
  if (!text || isCorosEmptyText(text)) return [];
  const json = decodeJsonReply(text);
  if (json === undefined) return [];
  const lists = collectLapLists(json);
  const groups: CorosLapGroup[] = [];
  for (const list of lists) {
    const laps: CorosLap[] = [];
    list.forEach((item, position) => {
      const lap = lapFromJson(item, position);
      if (lap) laps.push(lap);
    });
    if (laps.length > 0) {
      laps.sort((a, b) => a.index - b.index);
      groups.push({ laps });
    }
  }
  return groups;
}

/* -------------------------------------------------------------------------- */
/* Daily health                                                               */
/* -------------------------------------------------------------------------- */

export type CorosHealthDay = {
  date: string;
  steps: number | null;
  calories: number | null;
  restingHeartRate: number | null;
  averageHeartRate: number | null;
  minHeartRate: number | null;
  maxHeartRate: number | null;
  hrv: number | null;
  weightKg: number | null;
};

const DAY_HEADING_PATTERN = /^\s*(?:-{2,}\s*)?(\d{4}-\d{2}-\d{2}|\d{8})(?:\s*-{2,})?\s*$/gm;

function splitDayBlocks(text: string): { date: string; body: string }[] {
  const matches = [...text.matchAll(DAY_HEADING_PATTERN)];
  const blocks: { date: string; body: string }[] = [];
  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index]!;
    const date = normalizeDateKey(match[1] ?? "");
    if (!date) continue;
    const start = (match.index ?? 0) + match[0].length;
    const end = matches[index + 1]?.index ?? text.length;
    blocks.push({ date, body: text.slice(start, end) });
  }
  return blocks;
}

function healthFromJson(item: unknown): CorosHealthDay | null {
  if (!isRecord(item)) return null;
  const rawDate = toText(item.happenDay ?? item.date ?? item.day ?? item.dayKey);
  let date = rawDate ? normalizeDateKey(rawDate) : null;
  if (!date) {
    const timestamp = toNumber(item.startTime ?? item.timestamp ?? item.time);
    date = dateKeyFromTimestamp(timestamp);
  }
  if (!date) return null;
  const hrvRaw = item.hrv ?? item.avgHrv ?? item.hrvAvg ?? item.lastNightHrv;
  const hrvValue = isRecord(hrvRaw) ? toNumber(hrvRaw.avg ?? hrvRaw.value) : toNumber(hrvRaw);
  return {
    date,
    steps: toNumber(item.step ?? item.steps ?? item.totalSteps),
    calories: toNumber(item.calorie ?? item.calories ?? item.totalCalories),
    restingHeartRate: toNumber(item.rhr ?? item.restingHeartRate ?? item.restingHr ?? item.restingHeartrate),
    averageHeartRate: toNumber(item.avgHeartRate ?? item.averageHeartRate ?? item.avgHr),
    minHeartRate: toNumber(item.minHeartRate ?? item.minHr),
    maxHeartRate: toNumber(item.maxHeartRate ?? item.maxHr),
    hrv: hrvValue,
    weightKg: toNumber(item.weightKg ?? item.weight),
  };
}

/** Parse the reply of queryDailyHealthData. */
export function parseCorosDailyHealth(raw: string): CorosHealthDay[] {
  const text = raw.trim();
  if (!text || isCorosEmptyText(text)) return [];
  const json = decodeJsonReply(text);
  if (json !== undefined) {
    const list = findObjectArray(json, [
      "days",
      "records",
      "data",
      "list",
      "items",
      "healthData",
      "dailyHealthData",
    ]);
    if (!list) return [];
    const days = new Map<string, CorosHealthDay>();
    for (const item of list) {
      const day = healthFromJson(item);
      if (day) days.set(day.date, day);
    }
    return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  }
  const days = new Map<string, CorosHealthDay>();
  for (const block of splitDayBlocks(text)) {
    let { body } = block;
    body = body.replace(/\s*\|\s*/g, "\n");
    const num = (pattern: RegExp): number | null => {
      const match = pattern.exec(body);
      return match ? toNumber(match[1]) : null;
    };
    const heartLine =
      /Heart Rate:\s*Avg\s*(\d{2,3})\s*bpm(?:\s*\|\s*Min\s*(\d{2,3})\s*bpm)?(?:\s*\|\s*Max\s*(\d{2,3})\s*bpm)?/i.exec(
        block.body,
      );
    const day: CorosHealthDay = {
      date: block.date,
      steps: num(/Steps:\s*([\d,]+)/i),
      calories: num(/Calories:\s*([\d,.]+)\s*kcal/i),
      restingHeartRate: num(
        /(?:Test RHR|Resting(?: Heart Rate| HR)?|RHR)\s*:\s*(\d{2,3})\s*bpm/i,
      ),
      averageHeartRate: toNumber(heartLine?.[1]),
      minHeartRate:
        toNumber(heartLine?.[2]) ?? num(/\bMin(?:imum)?\s*(?:Heart Rate|HR)\s*:\s*(\d{2,3})\s*bpm/i),
      maxHeartRate:
        toNumber(heartLine?.[3]) ?? num(/\bMax(?:imum)?\s*(?:Heart Rate|HR)\s*:\s*(\d{2,3})\s*bpm/i),
      hrv: num(/HRV[^0-9\n]{0,24}(\d+(?:\.\d+)?)\s*ms/i),
      weightKg: num(/Weight\s*:\s*([\d.]+)\s*kg/i),
    };
    days.set(day.date, day);
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/* -------------------------------------------------------------------------- */
/* Sleep                                                                      */
/* -------------------------------------------------------------------------- */

export type CorosSleepDay = {
  date: string;
  sleepScore: number | null;
  sleepSeconds: number | null;
  napSeconds: number | null;
  awakeSeconds: number | null;
};

function durationFromLine(text: string, pattern: RegExp): number | null {
  const match = pattern.exec(text);
  if (!match?.[1]) return null;
  return parseCorosDuration(match[1].replace(/\([^)]*\)/g, "").trim());
}

/** Parse the reply of querySleepOverview. */
export function parseCorosSleepOverview(raw: string): CorosSleepDay[] {
  const text = raw.trim();
  if (!text || isCorosEmptyText(text)) return [];
  const json = decodeJsonReply(text);
  if (json !== undefined) {
    const list = findObjectArray(json, ["days", "records", "data", "list", "items", "sleepData"]);
    if (!list) return [];
    const days: CorosSleepDay[] = [];
    for (const item of list) {
      if (!isRecord(item)) continue;
      const rawDate = toText(item.happenDay ?? item.date ?? item.day);
      const date = rawDate ? normalizeDateKey(rawDate) : null;
      if (!date) continue;
      const scoreRaw = toNumber(item.sleepScore ?? item.score);
      const score = scoreRaw !== null && scoreRaw > 0 && scoreRaw <= 100 ? Math.round(scoreRaw) : null;
      const sleepSeconds =
        toNumber(item.sleepSeconds ?? item.totalSleepSeconds) ??
        (() => {
          const minutes = toNumber(item.totalSleep ?? item.sleepDuration);
          return minutes !== null && minutes > 0 ? Math.round(minutes * 60) : null;
        })();
      days.push({
        date,
        sleepScore: score,
        sleepSeconds,
        napSeconds: null,
        awakeSeconds: toNumber(item.awakeSeconds),
      });
    }
    return days.sort((a, b) => a.date.localeCompare(b.date));
  }
  const days: CorosSleepDay[] = [];
  for (const block of splitDayBlocks(text)) {
    const { body } = block;
    const scoreRaw = /Sleep Score:\s*(\d{1,3})/i.exec(body)?.[1];
    const scoreValue = scoreRaw !== undefined ? Number(scoreRaw) : null;
    const sleepScore =
      scoreValue !== null && Number.isFinite(scoreValue) && scoreValue > 0 && scoreValue <= 100
        ? Math.round(scoreValue)
        : null;
    const mainAsleep = durationFromLine(
      body,
      /Main Sleep\s*\([^)\n]*asleep[^)\n]*\)\s*:\s*([^\n]+)/i,
    );
    const dailySleep = durationFromLine(body, /Daily Sleep\s*:\s*([^\n]+)/i);
    const sleepSeconds =
      mainAsleep !== null && mainAsleep > 0 ? mainAsleep : dailySleep;
    const napSeconds = durationFromLine(body, /Naps Total\s*:\s*([^\n]+)/i);
    const awakeSeconds = durationFromLine(body, /Awake Time\s*:\s*([^\n]+)/i);
    if (sleepSeconds === null && sleepScore === null) continue;
    days.push({ date: block.date, sleepScore, sleepSeconds, napSeconds, awakeSeconds });
  }
  return days.sort((a, b) => a.date.localeCompare(b.date));
}

export type CorosHrvDay = { date: string; hrvMs: number | null };

/** Parse the reply of querySleepHrv. */
export function parseCorosSleepHrv(raw: string): CorosHrvDay[] {
  const text = raw.trim();
  if (!text || isCorosEmptyText(text)) return [];
  const json = decodeJsonReply(text);
  if (json !== undefined) {
    const list = findObjectArray(json, ["days", "records", "data", "list", "items", "hrvData"]);
    if (!list) return [];
    const days: CorosHrvDay[] = [];
    for (const item of list) {
      if (!isRecord(item)) continue;
      const rawDate = toText(item.happenDay ?? item.date ?? item.day);
      const date = rawDate ? normalizeDateKey(rawDate) : null;
      if (!date) continue;
      const hrvRaw = item.hrv ?? item.avgHrv ?? item.lastNightAvg ?? item.dailyAverage;
      const hrvMs = isRecord(hrvRaw) ? toNumber(hrvRaw.avg ?? hrvRaw.value) : toNumber(hrvRaw);
      days.push({ date, hrvMs });
    }
    return days.sort((a, b) => a.date.localeCompare(b.date));
  }
  const days: CorosHrvDay[] = [];
  for (const block of splitDayBlocks(text)) {
    const { body } = block;
    const patterns = [
      /Daily average[^0-9\n-]{0,24}(\d+(?:\.\d+)?)\s*ms/i,
      /(?:Average|Avg)[^0-9\n-]{0,24}(\d+(?:\.\d+)?)\s*ms/i,
      /HRV[^0-9\n-]{0,24}(\d+(?:\.\d+)?)\s*ms/i,
    ];
    let hrvMs: number | null = null;
    for (const pattern of patterns) {
      const match = pattern.exec(body);
      if (match) {
        hrvMs = toNumber(match[1]);
        break;
      }
    }
    if (hrvMs === null) {
      // Last resort: first "N ms" value that is not part of a range.
      const single = /(?<![\d-])(\d+(?:\.\d+)?)\s*ms(?!\s*[-–])/i.exec(body);
      if (single) hrvMs = toNumber(single[1]);
    }
    if (hrvMs === null) continue;
    days.push({ date: block.date, hrvMs: round(hrvMs, 1) });
  }
  return days.sort((a, b) => a.date.localeCompare(b.date));
}

/* -------------------------------------------------------------------------- */
/* Training schedule and homework IDs                                         */
/* -------------------------------------------------------------------------- */

/** Read the 64-bit plan ID out of a workout creation reply. */
export function extractCorosIdInPlan(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  const idPattern = /"?(?:idInPlan|id_in_plan)"?\s*[:=]\s*"?(\d{3,22})"?/i;
  const direct = idPattern.exec(text);
  if (direct?.[1]) return direct[1];
  const workoutId = /"?(?:workoutId|workout_id|planId|plan_id)"?\s*[:=]\s*"?(\d{3,22})"?/i.exec(text);
  if (workoutId?.[1]) return workoutId[1];
  const json = decodeJsonReply(text);
  if (isRecord(json)) {
    const value = toText(json.idInPlan ?? json.workoutId ?? json.planId ?? json.id);
    if (value && /^\d{3,22}$/.test(value)) return value;
  }
  return null;
}

/**
 * Look for a workout with this name in a training schedule reply. Returns
 * whether the name is present and its plan ID when it can be read.
 */
export function findCorosScheduledWorkout(
  raw: string,
  name: string,
): { found: boolean; id: string | null } {
  const wanted = name.trim().toLowerCase();
  const text = raw.trim();
  if (!wanted || !text) return { found: false, id: null };
  const json = decodeJsonReply(text);
  if (json !== undefined) {
    const stack: unknown[] = [json];
    let visited = 0;
    while (stack.length > 0 && visited < 5_000) {
      visited += 1;
      const current = stack.pop();
      if (Array.isArray(current)) {
        stack.push(...current);
        continue;
      }
      if (!isRecord(current)) continue;
      const label = toText(current.name ?? current.workoutName ?? current.title ?? current.courseName);
      if (label && label.toLowerCase() === wanted) {
        const id = toText(current.idInPlan ?? current.workoutId ?? current.planId ?? current.id);
        return { found: true, id: id && /^\d{3,22}$/.test(id) ? id : null };
      }
      for (const value of Object.values(current)) {
        if (value && typeof value === "object") stack.push(value);
      }
    }
  }
  const lower = text.toLowerCase();
  let from = 0;
  while (from < lower.length) {
    const index = lower.indexOf(wanted, from);
    if (index === -1) break;
    from = index + 1;
    // A short name can match the middle of another word; require a word start.
    const before = index === 0 ? "" : lower[index - 1]!;
    if (/[a-z0-9]/.test(before)) continue;
    // The name must end at a label boundary so "Easy" does not match "Easy Run".
    const rest = lower.slice(index + wanted.length);
    if (!/^\s*(?:$|[\n|:(–—-])/.test(rest)) continue;
    // Only read IDs from this entry, never from the previous scheduled item.
    const tail = text.slice(index + wanted.length, index + wanted.length + 400);
    const stop = /\n(?=\s*(?:[-*•]|\d+[.)])\s)/.exec(tail);
    const scoped = stop?.index !== undefined ? tail.slice(0, stop.index) : tail;
    return { found: true, id: extractCorosIdInPlan(scoped) };
  }
  return { found: false, id: null };
}
