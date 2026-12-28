import { z } from "zod";
import type { StravaActivity } from "./types";

/**
 * Pure helpers for the Strava history download. Free accounts can download
 * the last 3 months; full history needs the Plus plan. The server enforces
 * the window, and the client pages backward with a `before` cursor until
 * Strava returns a short page.
 */

export const STRAVA_FREE_HISTORY_DAYS = 90;
export const STRAVA_HISTORY_PAGE_SIZE = 100;
export const STRAVA_HISTORY_MAX_PAGES = 200;

export const STRAVA_HISTORY_RANGES = ["3m", "all"] as const;
export type StravaHistoryRange = (typeof STRAVA_HISTORY_RANGES)[number];

export type StravaHistoryPlan = "free" | "plus";

export const stravaHistoryRangeSchema = z.enum(STRAVA_HISTORY_RANGES);

export const STRAVA_HISTORY_PLUS_MESSAGE =
  "Full Strava history needs zone2.fyi Plus. Free accounts can download the last 3 months.";

export function isStravaHistoryRange(value: unknown): value is StravaHistoryRange {
  return (
    typeof value === "string" &&
    (STRAVA_HISTORY_RANGES as readonly string[]).includes(value)
  );
}

export function resolveHistoryPlan(isPlus: boolean): StravaHistoryPlan {
  return isPlus ? "plus" : "free";
}

export type StravaHistoryWindow = {
  /** Only activities that started after this Unix time (seconds). */
  after: number | null;
  /** True when the plan, not the chosen range, sets the window. */
  limited: boolean;
  /** Days kept by the free plan, or null when the range is not capped. */
  limitDays: number | null;
};

/**
 * Resolve the allowed download window for a range and plan. Returns null when
 * the plan cannot download the requested range.
 */
export function historyWindow(input: {
  range: StravaHistoryRange;
  plan: StravaHistoryPlan;
  nowSeconds: number;
}): StravaHistoryWindow | null {
  if (!Number.isFinite(input.nowSeconds)) return null;
  const now = Math.floor(input.nowSeconds);
  if (input.range === "all") {
    if (input.plan !== "plus") return null;
    return { after: null, limited: false, limitDays: null };
  }
  const after = now - STRAVA_FREE_HISTORY_DAYS * 86_400;
  return input.plan === "free"
    ? { after, limited: true, limitDays: STRAVA_FREE_HISTORY_DAYS }
    : { after, limited: false, limitDays: null };
}

export type StravaHistoryCursorInput = {
  activities: readonly Pick<StravaActivity, "startEpoch">[];
  pageSize: number;
  /** The `before` cursor sent for this page, or null for the first page. */
  previousBefore: number | null;
};

export type StravaHistoryCursor = {
  done: boolean;
  /** Cursor for the next (older) page, or null when the download is done. */
  nextBefore: number | null;
  oldestEpoch: number | null;
};

/**
 * Work out the cursor for the next page. Strava returns newest first, so the
 * next page asks for activities before the oldest start time on this page.
 * A cursor of `oldest + 1` makes sure activities that start at the exact
 * cursor second are never skipped; the client removes duplicates by id.
 */
export function nextHistoryCursor(
  input: StravaHistoryCursorInput,
): StravaHistoryCursor {
  const pageSize = Math.max(1, Math.floor(input.pageSize));
  let oldestEpoch: number | null = null;
  for (const activity of input.activities) {
    const epoch = activity.startEpoch;
    if (epoch === null || !Number.isFinite(epoch)) continue;
    const whole = Math.floor(epoch);
    if (oldestEpoch === null || whole < oldestEpoch) oldestEpoch = whole;
  }
  if (input.activities.length === 0 || oldestEpoch === null) {
    return { done: true, nextBefore: null, oldestEpoch };
  }
  if (input.activities.length < pageSize) {
    return { done: true, nextBefore: null, oldestEpoch };
  }
  const nextBefore = oldestEpoch + 1;
  // No progress toward older activities means there is nothing more to page.
  if (input.previousBefore !== null && nextBefore >= input.previousBefore) {
    return { done: true, nextBefore: null, oldestEpoch };
  }
  return { done: false, nextBefore, oldestEpoch };
}

/** Oldest and newest activity start times in seconds, for a range summary. */
export function historyEpochSpan(
  activities: readonly Pick<StravaActivity, "startEpoch">[],
): { oldestEpoch: number; newestEpoch: number } | null {
  let oldestEpoch: number | null = null;
  let newestEpoch: number | null = null;
  for (const activity of activities) {
    const epoch = activity.startEpoch;
    if (epoch === null || !Number.isFinite(epoch)) continue;
    const whole = Math.floor(epoch);
    if (oldestEpoch === null || whole < oldestEpoch) oldestEpoch = whole;
    if (newestEpoch === null || whole > newestEpoch) newestEpoch = whole;
  }
  if (oldestEpoch === null || newestEpoch === null) return null;
  return { oldestEpoch, newestEpoch };
}

function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text =
    typeof value === "boolean" ? (value ? "true" : "false") : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function metersOrBlank(value: number | null): number | string {
  return value === null || !Number.isFinite(value)
    ? ""
    : Math.round(value * 100) / 100;
}

function sortedOldestFirst(
  activities: readonly StravaActivity[],
): StravaActivity[] {
  return [...activities].sort((a, b) => {
    const aEpoch = a.startEpoch ?? Number.MAX_SAFE_INTEGER;
    const bEpoch = b.startEpoch ?? Number.MAX_SAFE_INTEGER;
    if (aEpoch !== bEpoch) return aEpoch - bEpoch;
    return a.id.localeCompare(b.id);
  });
}

/** Spreadsheet-friendly CSV of the history, oldest activity first. */
export function buildStravaHistoryCsv(
  activities: readonly StravaActivity[],
): string {
  const header = [
    "activity_id",
    "start_date",
    "start_date_local",
    "name",
    "sport",
    "distance_m",
    "moving_time_s",
    "elapsed_time_s",
    "average_speed_mps",
    "average_heart_rate_bpm",
    "max_heart_rate_bpm",
    "average_power_w",
    "relative_effort",
    "commute",
    "trainer",
    "manual",
  ];
  const rows = sortedOldestFirst(activities).map((activity) =>
    [
      activity.id,
      activity.startDate,
      activity.startDateLocal,
      activity.name,
      activity.sportType ?? activity.type,
      metersOrBlank(activity.distanceMeters),
      activity.movingTimeSeconds ?? "",
      activity.elapsedTimeSeconds ?? "",
      activity.averageSpeedMps,
      activity.averageHeartRate,
      activity.maxHeartRate,
      activity.averageWatts,
      activity.trainingLoad,
      activity.commute,
      activity.trainer,
      activity.manual,
    ]
      .map(csvCell)
      .join(","),
  );
  return [header.join(","), ...rows].join("\r\n");
}

export type StravaHistoryExportMeta = {
  range: StravaHistoryRange;
  plan: StravaHistoryPlan;
  limited: boolean;
  limitDays: number | null;
  exportedAt: string;
};

/** Pretty JSON export with the same allowlisted activities the API returns. */
export function buildStravaHistoryJson(
  activities: readonly StravaActivity[],
  meta: StravaHistoryExportMeta,
): string {
  return JSON.stringify(
    {
      source: "strava-api",
      exportedAt: meta.exportedAt,
      range: meta.range,
      plan: meta.plan,
      limited: meta.limited,
      limitDays: meta.limitDays,
      count: activities.length,
      activities: sortedOldestFirst(activities),
    },
    null,
    2,
  );
}

/** Safe download name, for example strava-history-full-2026-12-28.csv. */
export function stravaHistoryFilename(
  range: StravaHistoryRange,
  format: "csv" | "json",
  dateKey: string,
): string {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(dateKey)
    ? dateKey
    : new Date().toISOString().slice(0, 10);
  const span = range === "all" ? "full" : "3-months";
  return `strava-history-${span}-${safeDate}.${format}`;
}
