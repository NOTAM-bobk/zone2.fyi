import { addDays, isValidDateKey, type DateKey } from "@/lib/date-keys";
import { WearableApiError } from "../errors";
import { listFrom, wearableGet, type WearableHttpContext } from "../http";
import {
  emptyWellness,
  finiteNumber,
  nonNegativeNumber,
  recordValue,
  round,
  type WearablePullResult,
  type WearableRange,
  type WearableWellness,
} from "../types";

/**
 * Withings Health API. OAuth2 scopes: user.metrics, user.activity,
 * user.sleepevents. Client credentials go in the form body with
 * action=requesttoken; replies wrap data in { status, body }.
 *
 * Measure types used: 1 = weight (kg), 6 = fat ratio (%), 8 = fat mass (kg).
 */

const MEASURE_PAGE_LIMIT = 200;
const MAX_PAGES = 5;

/** Withings measurement value = value * 10^unit. */
export function withingsMeasureValue(value: unknown, unit: unknown): number | null {
  const raw = finiteNumber(value);
  const power = finiteNumber(unit);
  if (raw === null || power === null) return null;
  if (power < -6 || power > 6) return null;
  return raw * 10 ** power;
}

function dateKeyFromEpoch(value: unknown): DateKey | null {
  const seconds = finiteNumber(value);
  if (seconds === null || seconds <= 0) return null;
  // Withings timestamps are epoch seconds.
  const date = new Date(seconds * 1_000);
  if (Number.isNaN(date.getTime())) return null;
  const key = date.toISOString().slice(0, 10);
  return isValidDateKey(key) ? key : null;
}

function dateKeyFromText(value: unknown): DateKey | null {
  if (typeof value !== "string") return null;
  const key = value.trim().slice(0, 10);
  return isValidDateKey(key) ? key : null;
}

/** Parse Withings getmeas groups into daily weight and body fat readings. */
export function parseWithingsMeasures(raw: unknown): WearableWellness[] {
  const groups = listFrom(raw, ["measuregrps"]);
  const byDay = new Map<DateKey, { day: WearableWellness; date: number }>();
  for (const group of groups) {
    if (group.category === 2) continue; // self-tests are not body readings
    const dayKey = dateKeyFromEpoch(group.date);
    if (!dayKey) continue;
    const measures = Array.isArray(group.measures) ? group.measures : [];
    let weightKg: number | null = null;
    let bodyFat: number | null = null;
    for (const item of measures) {
      const record = recordValue(item);
      if (!record) continue;
      const type = finiteNumber(record.type);
      const value = withingsMeasureValue(record.value, record.unit);
      if (value === null) continue;
      if (type === 1 && value > 20 && value < 400) weightKg = round(value, 2);
      if (type === 6 && value > 0 && value <= 100) bodyFat = round(value, 1);
    }
    if (weightKg === null && bodyFat === null) continue;
    const date = finiteNumber(group.date) ?? 0;
    const existing = byDay.get(dayKey);
    if (existing && existing.date >= date) continue;
    const day = existing?.day ?? emptyWellness("withings", dayKey);
    if (weightKg !== null) day.weightKg = weightKg;
    if (bodyFat !== null) day.bodyFatPercent = bodyFat;
    byDay.set(dayKey, { day, date });
  }
  return [...byDay.values()].map((entry) => entry.day);
}

/** Parse Withings daily activity replies (getactivity). */
export function parseWithingsActivity(raw: unknown): WearableWellness[] {
  const rows = listFrom(raw, ["activities"]);
  const byDay = new Map<DateKey, WearableWellness>();
  for (const row of rows) {
    const dayKey = dateKeyFromText(row.date);
    if (!dayKey) continue;
    const steps = nonNegativeNumber(row.steps);
    if (steps === null) continue;
    const day = emptyWellness("withings", dayKey);
    day.steps = Math.round(steps);
    byDay.set(dayKey, day);
  }
  return [...byDay.values()];
}

/** Parse Withings sleep summary replies (getsummary). */
export function parseWithingsSleep(raw: unknown): WearableWellness[] {
  const rows = listFrom(raw, ["series"]);
  const byDay = new Map<DateKey, WearableWellness>();
  for (const row of rows) {
    const data = recordValue(row.data) ?? row;
    const dayKey =
      dateKeyFromText(row.date) ??
      dateKeyFromText(row.enddate) ??
      dateKeyFromText(row.startdate) ??
      dateKeyFromText(data.date);
    if (!dayKey) continue;
    const totalSleep =
      nonNegativeNumber(data.total_sleep_time) ??
      nonNegativeNumber(data.totalsleepduration) ??
      nonNegativeNumber(data.total_timeinbed);
    const score = finiteNumber(data.sleep_score);
    if (totalSleep === null && score === null) continue;
    const day = emptyWellness("withings", dayKey);
    if (totalSleep !== null && totalSleep > 0) {
      day.sleepSeconds = Math.round(totalSleep);
    }
    if (score !== null && score >= 0 && score <= 100) {
      day.sleepScore = round(score, 0);
    }
    byDay.set(dayKey, day);
  }
  return [...byDay.values()];
}

function mergeInto(
  target: Map<string, WearableWellness>,
  incoming: WearableWellness[],
  range: WearableRange,
): void {
  for (const entry of incoming) {
    if (entry.dayKey < range.from || entry.dayKey > range.to) continue;
    const existing = target.get(entry.dayKey);
    if (!existing) {
      target.set(entry.dayKey, entry);
      continue;
    }
    target.set(entry.dayKey, {
      ...existing,
      sleepSeconds: entry.sleepSeconds ?? existing.sleepSeconds,
      sleepScore: entry.sleepScore ?? existing.sleepScore,
      steps: entry.steps ?? existing.steps,
      weightKg: entry.weightKg ?? existing.weightKg,
      bodyFatPercent: entry.bodyFatPercent ?? existing.bodyFatPercent,
      hrv: entry.hrv ?? existing.hrv,
      restingHeartRate: entry.restingHeartRate ?? existing.restingHeartRate,
    });
  }
}

async function safeSection<T>(
  label: string,
  warnings: string[],
  run: () => Promise<T[]>,
): Promise<T[]> {
  try {
    return await run();
  } catch (error) {
    if (
      error instanceof WearableApiError &&
      (error.kind === "unauthorized" || error.kind === "rate_limited")
    ) {
      throw error;
    }
    warnings.push(`withings:${label}`);
    return [];
  }
}

export async function pullWithings(
  context: WearableHttpContext & { userId: string | null },
  range: WearableRange,
): Promise<WearablePullResult> {
  void context.userId;
  if (
    !isValidDateKey(range.from) ||
    !isValidDateKey(range.to) ||
    range.from > range.to
  ) {
    return { activities: [], wellness: [], warnings: [] };
  }
  const warnings: string[] = [];
  const wellness = new Map<string, WearableWellness>();
  const startSeconds = Math.floor(
    Date.parse(`${range.from}T00:00:00.000Z`) / 1_000,
  );
  const endSeconds = Math.floor(
    Date.parse(`${addDays(range.to, 1)}T00:00:00.000Z`) / 1_000,
  );
  const earliest = addDays(range.to, -365);
  const fromKey = range.from < earliest ? earliest : range.from;

  const measures = await safeSection("measures", warnings, async () => {
    const found: WearableWellness[] = [];
    let offset = 0;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const payload = await wearableGet("withings", context, "/measure", {
        action: "getmeas",
        meastype: "1,6,8",
        category: "1",
        startdate: String(startSeconds),
        enddate: String(endSeconds),
        offset: String(offset),
        limit: String(MEASURE_PAGE_LIMIT),
      });
      const groups = listFrom(payload, ["measuregrps"]);
      found.push(...parseWithingsMeasures(payload));
      if (groups.length < MEASURE_PAGE_LIMIT) break;
      offset += MEASURE_PAGE_LIMIT;
    }
    return found;
  });
  mergeInto(wellness, measures, { from: fromKey, to: range.to });

  const activity = await safeSection("activity", warnings, async () => {
    const payload = await wearableGet("withings", context, "/v2/measure", {
      action: "getactivity",
      startdateymd: fromKey,
      enddateymd: range.to,
      offset: "0",
      limit: String(MEASURE_PAGE_LIMIT),
    });
    return parseWithingsActivity(payload);
  });
  mergeInto(wellness, activity, { from: fromKey, to: range.to });

  const sleep = await safeSection("sleep", warnings, async () => {
    const payload = await wearableGet("withings", context, "/v2/sleep", {
      action: "getsummary",
      startdate: String(startSeconds),
      enddate: String(endSeconds),
      data_fields: "total_sleep_time,sleep_score,deepsleepduration,remsleepduration",
      offset: "0",
      limit: String(MEASURE_PAGE_LIMIT),
    });
    return parseWithingsSleep(payload);
  });
  mergeInto(wellness, sleep, { from: fromKey, to: range.to });

  return {
    activities: [],
    wellness: [...wellness.values()].sort((a, b) =>
      a.dayKey.localeCompare(b.dayKey),
    ),
    warnings,
  };
}

/** Lightweight Withings call to confirm the token still works. */
export async function checkWithings(context: WearableHttpContext): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  await wearableGet("withings", context, "/v2/measure", {
    action: "getactivity",
    startdateymd: today,
    enddateymd: today,
  });
}
