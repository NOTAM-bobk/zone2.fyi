/**
 * Read-only Google Health API client for the Fitbit connection. Every request
 * uses the signed-in person's OAuth access token; the app only reads data.
 */
import {
  addDays,
  isValidDateKey,
  type DateKey,
} from "@/lib/date-keys";
import { FITBIT_HEALTH_API_BASE, FITBIT_HEALTH_SIGNUP_URL } from "./config";
import { FitbitHealthError } from "./errors";

type FetchLike = typeof fetch;

export type FitbitFetchOptions = {
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_CHARS = 6_000_000;
const HEALTH_PATH_PATTERN = /^\/users\/me\/[A-Za-z0-9/_:.-]+$/;
const DATA_POINT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Exercise and sleep reconcile pages hold at most 25 data points. */
const RECONCILE_PAGE_SIZE = 25;
const MAX_EXERCISE_PAGES = 20;
const MAX_SLEEP_PAGES = 20;
const MAX_DAILY_PAGES = 3;
const MAX_SAMPLE_PAGES = 30;
const MAX_DISTANCE_PAGES = 10;
const MAX_ROLLUP_PAGES = 3;
/** Daily rollups accept at most 90 days per request for these data types. */
const ROLLUP_CHUNK_DAYS = 90;

export type FitbitIdentity = {
  healthUserId: string | null;
  legacyUserId: string | null;
};

export type FitbitZoneSeconds = {
  light: number;
  moderate: number;
  vigorous: number;
  peak: number;
};

export type FitbitExerciseSplit = {
  startTime: string;
  endTime: string;
  activeDurationSeconds: number | null;
  distanceMeters: number | null;
  averageHeartRate: number | null;
  averageSpeedMps: number | null;
  calories: number | null;
};

export type FitbitExercise = {
  id: string;
  name: string | null;
  exerciseType: string;
  startTime: string;
  endTime: string;
  /** Wall-clock start time in ISO form without a zone, for the calendar. */
  startDateLocal: string;
  startUtcOffsetSeconds: number | null;
  activeDurationSeconds: number | null;
  caloriesKcal: number | null;
  distanceMeters: number | null;
  steps: number | null;
  averageHeartRate: number | null;
  averageSpeedMps: number | null;
  elevationGainMeters: number | null;
  activeZoneMinutes: number | null;
  averageCadence: number | null;
  strideLengthMeters: number | null;
  verticalOscillationMm: number | null;
  verticalRatio: number | null;
  stanceTimeMs: number | null;
  zoneSeconds: FitbitZoneSeconds;
  splits: FitbitExerciseSplit[];
  deviceName: string | null;
};

export type FitbitSleepStage = {
  type: string;
  startTime: string;
  endTime: string;
};

export type FitbitSleepSession = {
  id: string | null;
  startTime: string;
  endTime: string;
  startUtcOffsetSeconds: number | null;
  endUtcOffsetSeconds: number | null;
  minutesAsleep: number;
  minutesAwake: number | null;
  minutesInSleepPeriod: number | null;
  minutesToFallAsleep: number | null;
  isMainSleep: boolean;
  isNap: boolean;
  stages: FitbitSleepStage[];
  /** Local calendar day the person woke up, used to group sleep by day. */
  wakeDate: DateKey | null;
};

export type FitbitHeartRateSample = { timeMs: number; bpm: number };
export type FitbitDistanceSample = { timeMs: number; meters: number };

export type FitbitDailyRestingHr = { date: DateKey; bpm: number };
export type FitbitDailyHrv = { date: DateKey; ms: number };
export type FitbitDailySteps = { date: DateKey; steps: number };
export type FitbitDailyWeight = { date: DateKey; weightKg: number };

export type FitbitDateRange = { from: DateKey; to: DateKey };

// ---------------------------------------------------------------------------
// Small value readers. Google Health API uses int64 as strings and protobuf
// durations such as "1800s".
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown, maxLength = 300): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  return trimmed;
}

function num(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim().length <= 32) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function nonNeg(value: unknown): number | null {
  const parsed = num(value);
  return parsed !== null && parsed >= 0 ? parsed : null;
}

/** Google duration string ("1800s", "43.2s", "-28800s") as seconds. */
export function durationSeconds(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const match = /^(-?\d+(?:\.\d+)?)s$/.exec(value.trim());
  if (!match) return null;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) ? seconds : null;
}

function parseTimestamp(value: unknown): number | null {
  const raw = str(value, 64);
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

/** Local wall-clock ISO string (no zone) from a UTC instant and offset. */
function localIsoFromMs(ms: number, offsetSeconds: number | null): string {
  const shifted = ms + (offsetSeconds ?? 0) * 1_000;
  return new Date(shifted).toISOString().slice(0, 19);
}

function localDateKey(ms: number, offsetSeconds: number | null): DateKey {
  return localIsoFromMs(ms, offsetSeconds).slice(0, 10);
}

function dateFromObject(value: unknown): DateKey | null {
  const record = asRecord(value);
  if (!record) return null;
  const year = num(record.year);
  const month = num(record.month);
  const day = num(record.day);
  if (
    year === null ||
    month === null ||
    day === null ||
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day)
  ) {
    return null;
  }
  const key = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isValidDateKey(key) ? key : null;
}

function dateToObject(key: DateKey): {
  year: number;
  month: number;
  day: number;
} {
  return {
    year: Number(key.slice(0, 4)),
    month: Number(key.slice(5, 7)),
    day: Number(key.slice(8, 10)),
  };
}

/** Inclusive date chunks of at most `days` days that cover [from, to]. */
export function chunkDateRanges(
  from: DateKey,
  to: DateKey,
  days: number,
): FitbitDateRange[] {
  const chunks: FitbitDateRange[] = [];
  if (!isValidDateKey(from) || !isValidDateKey(to) || from > to) return chunks;
  const size = Math.max(1, Math.floor(days));
  let start = from;
  while (start <= to) {
    const candidate = addDays(start, size - 1);
    const end = candidate > to ? to : candidate;
    chunks.push({ from: start, to: end });
    start = addDays(end, 1);
  }
  return chunks;
}

function clampRange(range: FitbitDateRange, maxDays: number): FitbitDateRange | null {
  if (!isValidDateKey(range.from) || !isValidDateKey(range.to)) return null;
  if (range.from > range.to) return null;
  const earliest = addDays(range.to, -(maxDays - 1));
  return {
    from: range.from < earliest ? earliest : range.from,
    to: range.to,
  };
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

function parseRetryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(300_000, Math.max(1_000, Math.round(seconds * 1_000)));
  }
  const at = Date.parse(header);
  if (Number.isFinite(at)) {
    const delta = at - Date.now();
    if (delta > 0) return Math.min(300_000, Math.max(1_000, delta));
  }
  return null;
}

type GoogleErrorInfo = {
  apiStatus: string | null;
  message: string;
  reasons: string[];
  redirectUri: string | null;
};

function parseGoogleError(text: string): GoogleErrorInfo {
  const empty: GoogleErrorInfo = {
    apiStatus: null,
    message: "",
    reasons: [],
    redirectUri: null,
  };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return { ...empty, message: text.slice(0, 500) };
  }
  const error = asRecord(asRecord(parsed)?.error);
  if (!error) return empty;
  const reasons: string[] = [];
  let redirectUri: string | null = null;
  const details = Array.isArray(error.details) ? error.details : [];
  for (const detail of details) {
    const record = asRecord(detail);
    if (!record) continue;
    const reason = str(record.reason, 120);
    if (reason) reasons.push(reason);
    const metadata = asRecord(record.metadata);
    const candidate = str(metadata?.redirect_uri, 500);
    if (candidate && !redirectUri) redirectUri = candidate;
  }
  return {
    apiStatus: str(error.status, 80),
    message: str(error.message, 1_000) ?? "",
    reasons,
    redirectUri,
  };
}

/** Only Google and Fitbit hosts are allowed as the Google Health signup link. */
function safeSignupUrl(value: string | null): string {
  if (!value) return FITBIT_HEALTH_SIGNUP_URL;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return FITBIT_HEALTH_SIGNUP_URL;
    const host = url.hostname.toLowerCase();
    const allowed =
      host === "fitbit.google.com" ||
      host === "fitbit.com" ||
      host.endsWith(".fitbit.com") ||
      host === "google.com" ||
      host.endsWith(".google.com");
    return allowed ? url.href : FITBIT_HEALTH_SIGNUP_URL;
  } catch {
    return FITBIT_HEALTH_SIGNUP_URL;
  }
}

function errorForResponse(
  status: number,
  text: string,
  headers: Headers,
): FitbitHealthError {
  const info = parseGoogleError(text);
  const retryAfter = parseRetryAfterMs(headers.get("retry-after"));
  if (status === 400) {
    if (
      info.reasons.includes("ACCOUNT_NOT_LINKED") ||
      /not linked to google health/i.test(info.message)
    ) {
      return new FitbitHealthError("account_not_linked", 400, {
        signupUrl: safeSignupUrl(info.redirectUri),
      });
    }
    return new FitbitHealthError("upstream", status);
  }
  if (status === 401) return new FitbitHealthError("unauthorized", 401);
  if (status === 403) {
    const joined = `${info.apiStatus ?? ""} ${info.reasons.join(" ")} ${info.message}`;
    if (
      /RATE_LIMIT|rateLimitExceeded|RESOURCE_EXHAUSTED|quota/i.test(joined)
    ) {
      return new FitbitHealthError("rate_limited", 403, {
        retryAfterMs: retryAfter ?? 60_000,
      });
    }
    if (
      /SERVICE_DISABLED|accessNotConfigured|has not been used in project|API is not enabled/i.test(
        joined,
      )
    ) {
      return new FitbitHealthError("api_disabled", 403);
    }
    return new FitbitHealthError("forbidden", 403);
  }
  if (status === 404) return new FitbitHealthError("not_found", 404);
  if (status === 429) {
    return new FitbitHealthError("rate_limited", 429, {
      retryAfterMs: retryAfter ?? 60_000,
    });
  }
  return new FitbitHealthError("upstream", status);
}

async function healthFetch(
  path: string,
  accessToken: string,
  init: {
    method?: "GET" | "POST";
    query?: Record<string, string>;
    body?: unknown;
  },
  options: FitbitFetchOptions,
): Promise<unknown> {
  if (!HEALTH_PATH_PATTERN.test(path)) {
    throw new FitbitHealthError("upstream");
  }
  const url = new URL(`${FITBIT_HEALTH_API_BASE}/v4${path}`);
  for (const [key, value] of Object.entries(init.query ?? {})) {
    url.searchParams.set(key, value);
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  const onAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    let response: Response;
    try {
      response = await fetchImpl(url.toString(), {
        method: init.method ?? "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
          ...(init.body !== undefined
            ? { "Content-Type": "application/json" }
            : {}),
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        cache: "no-store",
        // Never follow redirects with a bearer token attached.
        redirect: "manual",
        signal: controller.signal,
      });
    } catch {
      if (options.signal?.aborted) throw new FitbitHealthError("network");
      throw new FitbitHealthError("network");
    }
    if (
      response.type === "opaqueredirect" ||
      (response.status >= 300 && response.status < 400)
    ) {
      await response.body?.cancel().catch(() => undefined);
      throw new FitbitHealthError("upstream", response.status);
    }
    let text: string;
    try {
      text = await response.text();
    } catch {
      throw new FitbitHealthError("invalid_response", response.status);
    }
    if (text.length > MAX_RESPONSE_CHARS) {
      throw new FitbitHealthError("invalid_response", response.status);
    }
    if (!response.ok) {
      throw errorForResponse(response.status, text, response.headers);
    }
    if (!text) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new FitbitHealthError("invalid_response", response.status);
    }
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

/**
 * Confirm the Google Account is linked to Google Health and read its IDs.
 * Throws `FitbitHealthError("account_not_linked")` when it is not linked.
 */
export async function getFitbitIdentity(
  accessToken: string,
  options: FitbitFetchOptions = {},
): Promise<FitbitIdentity> {
  const payload = await healthFetch("/users/me/identity", accessToken, {}, options);
  const record = asRecord(payload);
  if (!record) throw new FitbitHealthError("invalid_response");
  const healthUserId = str(record.healthUserId, 80);
  const legacyUserId = str(record.legacyUserId, 80);
  if (!healthUserId && !legacyUserId) {
    throw new FitbitHealthError("invalid_response");
  }
  return { healthUserId, legacyUserId };
}

// ---------------------------------------------------------------------------
// Paginated list helper
// ---------------------------------------------------------------------------

async function listPages(
  path: string,
  accessToken: string,
  input: {
    query: Record<string, string>;
    pageSize: number;
    maxPages: number;
    arrayKey: string;
  },
  options: FitbitFetchOptions,
): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  let pageToken: string | null = null;
  for (let page = 0; page < input.maxPages; page += 1) {
    const query: Record<string, string> = {
      ...input.query,
      pageSize: String(input.pageSize),
    };
    if (pageToken) query.pageToken = pageToken;
    const payload = await healthFetch(path, accessToken, { query }, options);
    const record = asRecord(payload);
    if (!record) throw new FitbitHealthError("invalid_response");
    const list = record[input.arrayKey];
    if (list === undefined || list === null) {
      if (page === 0) return items;
      break;
    }
    if (!Array.isArray(list)) throw new FitbitHealthError("invalid_response");
    for (const item of list) {
      const entry = asRecord(item);
      if (entry) items.push(entry);
    }
    const next = str(record.nextPageToken, 4_096);
    if (!next) break;
    pageToken = next;
  }
  return items;
}

// ---------------------------------------------------------------------------
// Exercise (workouts)
// ---------------------------------------------------------------------------

function dataPointId(record: Record<string, unknown>): string | null {
  for (const key of ["name", "dataPointName"]) {
    const raw = str(record[key], 300);
    const match = raw ? /dataPoints\/([^/]+)$/.exec(raw) : null;
    if (match?.[1] && DATA_POINT_ID_PATTERN.test(match[1])) return match[1];
  }
  return null;
}

function parseZoneSeconds(raw: unknown): FitbitZoneSeconds {
  const record = asRecord(raw);
  const value = (key: string) => Math.max(0, Math.round(durationSeconds(record?.[key]) ?? 0));
  return {
    light: value("lightTime"),
    moderate: value("moderateTime"),
    vigorous: value("vigorousTime"),
    peak: value("peakTime"),
  };
}

function parseExerciseSplits(raw: unknown, startMs: number, endMs: number): FitbitExerciseSplit[] {
  if (!Array.isArray(raw)) return [];
  const splits: FitbitExerciseSplit[] = [];
  for (const item of raw) {
    const record = asRecord(item);
    if (!record) continue;
    const start = parseTimestamp(record.startTime) ?? startMs;
    const end = parseTimestamp(record.endTime) ?? endMs;
    if (end <= start) continue;
    const metrics = asRecord(record.metricsSummary);
    const active = nonNeg(durationSeconds(record.activeDuration));
    const elapsed = (end - start) / 1_000;
    const distanceMm = nonNeg(metrics?.distanceMillimeters);
    const distanceMeters = distanceMm === null ? null : distanceMm / 1_000;
    const speedMm = nonNeg(metrics?.averageSpeedMillimetersPerSecond);
    const duration = active ?? elapsed;
    splits.push({
      startTime: new Date(start).toISOString(),
      endTime: new Date(end).toISOString(),
      activeDurationSeconds: active,
      distanceMeters:
        distanceMeters === null ? null : Math.round(distanceMeters * 100) / 100,
      averageHeartRate: nonNeg(metrics?.averageHeartRateBeatsPerMinute),
      averageSpeedMps:
        speedMm !== null
          ? Math.round((speedMm / 1_000) * 1000) / 1000
          : distanceMeters !== null && duration > 0
            ? Math.round((distanceMeters / duration) * 1000) / 1000
            : null,
      calories: nonNeg(metrics?.caloriesKcal),
    });
  }
  return splits;
}

/** Turn one Exercise data point into the allowlisted internal shape. */
export function normalizeFitbitExercise(raw: unknown): FitbitExercise | null {
  const record = asRecord(raw);
  if (!record) return null;
  const id = dataPointId(record);
  const exercise = asRecord(record.exercise);
  if (!id || !exercise) return null;
  const interval = asRecord(exercise.interval);
  if (!interval) return null;
  const startMs = parseTimestamp(interval.startTime);
  const endMs = parseTimestamp(interval.endTime);
  if (startMs === null || endMs === null || endMs <= startMs) return null;

  const startOffset = durationSeconds(interval.startUtcOffset);
  const exerciseType = str(exercise.exerciseType, 80) ?? "OTHER";
  const metrics = asRecord(exercise.metricsSummary);
  const mobility = asRecord(metrics?.mobilityMetrics);
  const active = nonNeg(durationSeconds(exercise.activeDuration));
  const elapsed = (endMs - startMs) / 1_000;
  const moving = active ?? elapsed;

  const distanceMm = nonNeg(metrics?.distanceMillimeters);
  const distanceMeters = distanceMm === null ? null : distanceMm / 1_000;
  const speedMm = nonNeg(metrics?.averageSpeedMillimetersPerSecond);
  const elevationMm = nonNeg(metrics?.elevationGainMillimeters);
  const strideMm = nonNeg(mobility?.avgStrideLengthMillimeters);
  const oscillationMm = nonNeg(mobility?.avgVerticalOscillationMillimeters);
  const contactSeconds = nonNeg(durationSeconds(mobility?.avgGroundContactTimeDuration));
  const cadence = nonNeg(mobility?.avgCadenceStepsPerMinute);
  const splitRaw = Array.isArray(exercise.splitSummaries) && exercise.splitSummaries.length > 0
    ? exercise.splitSummaries
    : exercise.splits;
  const device = asRecord(asRecord(record.dataSource)?.device);

  return {
    id,
    name: str(exercise.displayName, 160),
    exerciseType,
    startTime: new Date(startMs).toISOString(),
    endTime: new Date(endMs).toISOString(),
    startDateLocal: localIsoFromMs(startMs, startOffset),
    startUtcOffsetSeconds: startOffset,
    activeDurationSeconds: active,
    caloriesKcal: nonNeg(metrics?.caloriesKcal),
    distanceMeters:
      distanceMeters === null ? null : Math.round(distanceMeters * 100) / 100,
    steps: nonNeg(metrics?.steps),
    averageHeartRate: nonNeg(metrics?.averageHeartRateBeatsPerMinute),
    averageSpeedMps:
      speedMm !== null
        ? Math.round((speedMm / 1_000) * 1000) / 1000
        : distanceMeters !== null && moving > 0
          ? Math.round((distanceMeters / moving) * 1000) / 1000
          : null,
    elevationGainMeters:
      elevationMm === null ? null : Math.round((elevationMm / 1_000) * 10) / 10,
    activeZoneMinutes: nonNeg(metrics?.activeZoneMinutes),
    averageCadence: cadence,
    strideLengthMeters:
      strideMm === null ? null : Math.round((strideMm / 1_000) * 100) / 100,
    verticalOscillationMm: oscillationMm,
    verticalRatio: nonNeg(mobility?.avgVerticalRatio),
    stanceTimeMs:
      contactSeconds === null ? null : Math.round(contactSeconds * 1_000),
    zoneSeconds: parseZoneSeconds(metrics?.heartRateZoneDurations),
    splits: parseExerciseSplits(splitRaw, startMs, endMs),
    deviceName: str(device?.displayName, 120),
  };
}

/** All exercise sessions whose local start date falls in [from, to]. */
export async function listFitbitExercises(
  accessToken: string,
  range: FitbitDateRange,
  options: FitbitFetchOptions = {},
): Promise<FitbitExercise[]> {
  const clamped = clampRange(range, 3_650);
  if (!clamped) return [];
  const endExclusive = addDays(clamped.to, 1);
  const filter = `exercise.interval.civil_start_time >= "${clamped.from}" AND exercise.interval.civil_start_time < "${endExclusive}"`;
  const raw = await listPages(
    "/users/me/dataTypes/exercise/dataPoints:reconcile",
    accessToken,
    {
      query: { filter },
      pageSize: RECONCILE_PAGE_SIZE,
      maxPages: MAX_EXERCISE_PAGES,
      arrayKey: "dataPoints",
    },
    options,
  );
  const seen = new Set<string>();
  const result: FitbitExercise[] = [];
  for (const item of raw) {
    const exercise = normalizeFitbitExercise(item);
    if (!exercise || seen.has(exercise.id)) continue;
    seen.add(exercise.id);
    result.push(exercise);
  }
  return result.sort((a, b) => a.startTime.localeCompare(b.startTime));
}

/** One exercise session. Throws not_found when it does not exist. */
export async function getFitbitExercise(
  accessToken: string,
  id: string,
  options: FitbitFetchOptions = {},
): Promise<FitbitExercise> {
  if (!DATA_POINT_ID_PATTERN.test(id)) {
    throw new FitbitHealthError("not_found", 404);
  }
  const raw = await healthFetch(
    `/users/me/dataTypes/exercise/dataPoints/${id}`,
    accessToken,
    {},
    options,
  );
  const exercise = normalizeFitbitExercise(raw);
  if (!exercise) throw new FitbitHealthError("invalid_response");
  return exercise;
}

// ---------------------------------------------------------------------------
// Sleep
// ---------------------------------------------------------------------------

export function normalizeFitbitSleep(raw: unknown): FitbitSleepSession | null {
  const record = asRecord(raw);
  if (!record) return null;
  const sleep = asRecord(record.sleep);
  if (!sleep) return null;
  const interval = asRecord(sleep.interval);
  if (!interval) return null;
  const startMs = parseTimestamp(interval.startTime);
  const endMs = parseTimestamp(interval.endTime);
  if (startMs === null || endMs === null || endMs <= startMs) return null;
  const summary = asRecord(sleep.summary);
  const minutesAsleep = nonNeg(summary?.minutesAsleep);
  if (minutesAsleep === null) return null;

  const startOffset = durationSeconds(interval.startUtcOffset);
  const endOffset = durationSeconds(interval.endUtcOffset);
  const metadata = asRecord(sleep.metadata);
  const stages: FitbitSleepStage[] = [];
  if (Array.isArray(sleep.stages)) {
    for (const item of sleep.stages) {
      const stage = asRecord(item);
      const type = str(stage?.type, 40);
      const stageStart = parseTimestamp(stage?.startTime);
      const stageEnd = parseTimestamp(stage?.endTime);
      if (!type || stageStart === null || stageEnd === null || stageEnd <= stageStart) {
        continue;
      }
      stages.push({
        type: type.toUpperCase(),
        startTime: new Date(stageStart).toISOString(),
        endTime: new Date(stageEnd).toISOString(),
      });
    }
  }
  stages.sort((a, b) => a.startTime.localeCompare(b.startTime));

  return {
    id: dataPointId(record),
    startTime: new Date(startMs).toISOString(),
    endTime: new Date(endMs).toISOString(),
    startUtcOffsetSeconds: startOffset,
    endUtcOffsetSeconds: endOffset,
    minutesAsleep,
    minutesAwake: nonNeg(summary?.minutesAwake),
    minutesInSleepPeriod: nonNeg(summary?.minutesInSleepPeriod),
    minutesToFallAsleep: nonNeg(summary?.minutesToFallAsleep),
    isMainSleep: metadata?.mainSleep === true,
    isNap: metadata?.nap === true,
    stages,
    wakeDate: localDateKey(endMs, endOffset),
  };
}

/** Sleep sessions whose local wake date falls in [from, to]. */
export async function listFitbitSleep(
  accessToken: string,
  range: FitbitDateRange,
  options: FitbitFetchOptions = {},
): Promise<FitbitSleepSession[]> {
  const clamped = clampRange(range, 400);
  if (!clamped) return [];
  const endExclusive = addDays(clamped.to, 1);
  const filter = `sleep.interval.civil_end_time >= "${clamped.from}" AND sleep.interval.civil_end_time < "${endExclusive}"`;
  const raw = await listPages(
    "/users/me/dataTypes/sleep/dataPoints:reconcile",
    accessToken,
    {
      query: { filter },
      pageSize: RECONCILE_PAGE_SIZE,
      maxPages: MAX_SLEEP_PAGES,
      arrayKey: "dataPoints",
    },
    options,
  );
  const sessions: FitbitSleepSession[] = [];
  for (const item of raw) {
    const session = normalizeFitbitSleep(item);
    if (session) sessions.push(session);
  }
  return sessions.sort((a, b) => a.startTime.localeCompare(b.startTime));
}

// ---------------------------------------------------------------------------
// Heart rate and distance samples (activity charts)
// ---------------------------------------------------------------------------

function isValidSampleRange(fromIso: string, toIso: string): boolean {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  return Number.isFinite(from) && Number.isFinite(to) && from < to;
}

/** Heart-rate samples between two instants, ordered by time. */
export async function listFitbitHeartRateSamples(
  accessToken: string,
  fromIso: string,
  toIso: string,
  options: FitbitFetchOptions = {},
): Promise<FitbitHeartRateSample[]> {
  if (!isValidSampleRange(fromIso, toIso)) return [];
  const filter = `heart_rate.sample_time.physical_time >= "${fromIso}" AND heart_rate.sample_time.physical_time < "${toIso}"`;
  const raw = await listPages(
    "/users/me/dataTypes/heart-rate/dataPoints",
    accessToken,
    {
      query: { filter },
      pageSize: 1_000,
      maxPages: MAX_SAMPLE_PAGES,
      arrayKey: "dataPoints",
    },
    options,
  );
  const byTime = new Map<number, number>();
  for (const item of raw) {
    const heartRate = asRecord(item.heartRate);
    const sampleTime = asRecord(heartRate?.sampleTime);
    const timeMs = parseTimestamp(sampleTime?.physicalTime ?? sampleTime?.civilTime);
    const bpm = nonNeg(heartRate?.beatsPerMinute);
    if (timeMs === null || bpm === null || bpm <= 0 || bpm > 400) continue;
    if (!byTime.has(timeMs)) byTime.set(timeMs, bpm);
  }
  return [...byTime.entries()]
    .map(([timeMs, bpm]) => ({ timeMs, bpm }))
    .sort((a, b) => a.timeMs - b.timeMs);
}

/** Distance records (cumulative odometer changes) between two instants. */
export async function listFitbitDistanceSamples(
  accessToken: string,
  fromIso: string,
  toIso: string,
  options: FitbitFetchOptions = {},
): Promise<FitbitDistanceSample[]> {
  if (!isValidSampleRange(fromIso, toIso)) return [];
  const filter = `distance.interval.start_time >= "${fromIso}" AND distance.interval.start_time < "${toIso}"`;
  const raw = await listPages(
    "/users/me/dataTypes/distance/dataPoints",
    accessToken,
    {
      query: { filter },
      pageSize: 1_000,
      maxPages: MAX_DISTANCE_PAGES,
      arrayKey: "dataPoints",
    },
    options,
  );
  const byTime = new Map<number, number>();
  for (const item of raw) {
    const distance = asRecord(item.distance);
    const interval = asRecord(distance?.interval);
    const timeMs = parseTimestamp(interval?.startTime);
    const millimeters = nonNeg(distance?.millimeters);
    if (timeMs === null || millimeters === null) continue;
    if (!byTime.has(timeMs)) byTime.set(timeMs, millimeters / 1_000);
  }
  return [...byTime.entries()]
    .map(([timeMs, meters]) => ({ timeMs, meters }))
    .sort((a, b) => a.timeMs - b.timeMs);
}

// ---------------------------------------------------------------------------
// Daily health data
// ---------------------------------------------------------------------------

/** Daily resting heart rate readings in [from, to]. */
export async function listFitbitRestingHeartRate(
  accessToken: string,
  range: FitbitDateRange,
  options: FitbitFetchOptions = {},
): Promise<FitbitDailyRestingHr[]> {
  if (!isValidDateKey(range.from) || !isValidDateKey(range.to) || range.from > range.to) {
    return [];
  }
  const endExclusive = addDays(range.to, 1);
  const filter = `daily_resting_heart_rate.date >= "${range.from}" AND daily_resting_heart_rate.date < "${endExclusive}"`;
  const raw = await listPages(
    "/users/me/dataTypes/daily-resting-heart-rate/dataPoints",
    accessToken,
    {
      query: { filter },
      pageSize: 1_000,
      maxPages: MAX_DAILY_PAGES,
      arrayKey: "dataPoints",
    },
    options,
  );
  const byDate = new Map<DateKey, number>();
  for (const item of raw) {
    const data = asRecord(item.dailyRestingHeartRate);
    const date = dateFromObject(data?.date);
    const bpm = nonNeg(data?.beatsPerMinute);
    if (!date || bpm === null || bpm <= 0 || bpm > 300) continue;
    if (!byDate.has(date)) byDate.set(date, bpm);
  }
  return [...byDate.entries()]
    .map(([date, bpm]) => ({ date, bpm }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Daily heart rate variability (RMSSD, milliseconds) in [from, to]. */
export async function listFitbitHrv(
  accessToken: string,
  range: FitbitDateRange,
  options: FitbitFetchOptions = {},
): Promise<FitbitDailyHrv[]> {
  if (!isValidDateKey(range.from) || !isValidDateKey(range.to) || range.from > range.to) {
    return [];
  }
  const endExclusive = addDays(range.to, 1);
  const filter = `daily_heart_rate_variability.date >= "${range.from}" AND daily_heart_rate_variability.date < "${endExclusive}"`;
  const raw = await listPages(
    "/users/me/dataTypes/daily-heart-rate-variability/dataPoints",
    accessToken,
    {
      query: { filter },
      pageSize: 1_000,
      maxPages: MAX_DAILY_PAGES,
      arrayKey: "dataPoints",
    },
    options,
  );
  const byDate = new Map<DateKey, number>();
  for (const item of raw) {
    const data = asRecord(item.dailyHeartRateVariability);
    const date = dateFromObject(data?.date);
    const ms = nonNeg(data?.averageHeartRateVariabilityMilliseconds);
    if (!date || ms === null || ms <= 0) continue;
    if (!byDate.has(date)) byDate.set(date, ms);
  }
  return [...byDate.entries()]
    .map(([date, ms]) => ({ date, ms }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

type RollupPoint = {
  date: DateKey;
  steps: number | null;
  weightKg: number | null;
};

async function dailyRollUp(
  accessToken: string,
  dataType: "steps" | "weight",
  range: FitbitDateRange,
  options: FitbitFetchOptions,
): Promise<Map<DateKey, RollupPoint>> {
  const points = new Map<DateKey, RollupPoint>();
  for (const chunk of chunkDateRanges(range.from, range.to, ROLLUP_CHUNK_DAYS)) {
    let pageToken: string | null = null;
    for (let page = 0; page < MAX_ROLLUP_PAGES; page += 1) {
      const payload = await healthFetch(
        `/users/me/dataTypes/${dataType}/dataPoints:dailyRollUp`,
        accessToken,
        {
          method: "POST",
          body: {
            range: {
              start: { date: dateToObject(chunk.from) },
              end: { date: dateToObject(addDays(chunk.to, 1)) },
            },
            windowSizeDays: 1,
            pageSize: 1_000,
            ...(pageToken ? { pageToken } : {}),
          },
        },
        options,
      );
      const record = asRecord(payload);
      if (!record) throw new FitbitHealthError("invalid_response");
      const list = record.rollupDataPoints;
      if (list !== undefined && list !== null && !Array.isArray(list)) {
        throw new FitbitHealthError("invalid_response");
      }
      for (const item of Array.isArray(list) ? list : []) {
        const row = asRecord(item);
        if (!row) continue;
        const civilStart = asRecord(row.civilStartTime);
        const date = dateFromObject(civilStart?.date);
        if (!date || date < range.from || date > range.to) continue;
        const stepsRaw = asRecord(row.steps)?.countSum;
        const weightRaw = asRecord(row.weight)?.weightGramsAvg;
        const steps = nonNeg(stepsRaw);
        const weightGrams = nonNeg(weightRaw);
        const existing = points.get(date) ?? {
          date,
          steps: null,
          weightKg: null,
        };
        if (steps !== null) existing.steps = (existing.steps ?? 0) + Math.round(steps);
        if (weightGrams !== null && weightGrams > 0) {
          existing.weightKg = Math.round(weightGrams) / 1_000;
        }
        points.set(date, existing);
      }
      const next = str(record.nextPageToken, 4_096);
      if (!next) break;
      pageToken = next;
    }
  }
  return points;
}

/** Daily step totals in [from, to] (at most 366 days are read). */
export async function listFitbitSteps(
  accessToken: string,
  range: FitbitDateRange,
  options: FitbitFetchOptions = {},
): Promise<FitbitDailySteps[]> {
  const clamped = clampRange(range, 366);
  if (!clamped) return [];
  const points = await dailyRollUp(accessToken, "steps", clamped, options);
  return [...points.values()]
    .filter((point): point is RollupPoint & { steps: number } => point.steps !== null)
    .map((point) => ({ date: point.date, steps: point.steps }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Daily weight readings in [from, to] (at most 366 days are read). */
export async function listFitbitWeight(
  accessToken: string,
  range: FitbitDateRange,
  options: FitbitFetchOptions = {},
): Promise<FitbitDailyWeight[]> {
  const clamped = clampRange(range, 366);
  if (!clamped) return [];
  const points = await dailyRollUp(accessToken, "weight", clamped, options);
  return [...points.values()]
    .filter(
      (point): point is RollupPoint & { weightKg: number } =>
        point.weightKg !== null,
    )
    .map((point) => ({ date: point.date, weightKg: point.weightKg }))
    .sort((a, b) => a.date.localeCompare(b.date));
}
