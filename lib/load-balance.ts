/**
 * Training monotony and strain (Foster's monitoring), following the RUNALYZE
 * calculation: seven daily loads including rest days as zero.
 *
 * Monotony = average daily load / standard deviation of the 7 daily loads,
 * capped to 0–10. Above 1.5 is a warning, above 2.0 is critical.
 * Training strain = weekly load × monotony (which equals average × 7 × monotony).
 */
import { getActivityDateKey } from "@/lib/calendar";
import { addDays, eachDayKey, isValidDateKey, type DateKey } from "@/lib/date-keys";
import type { ActivitySummary } from "@/lib/intervals/types";

export const MONOTONY_DAYS = 7;
export const CHRONIC_DAYS = 28;
export const MONOTONY_WARNING = 1.5;
export const MONOTONY_CRITICAL = 2;
export const MONOTONY_MAX = 10;

export type MonotonyStatus = "none" | "varied" | "watch" | "high";

export type LoadBalanceDay = {
  date: DateKey;
  load: number;
};

export type MonotonySummary = {
  /** Oldest to newest, 7 days ending today. */
  days: LoadBalanceDay[];
  weeklyLoad: number;
  /** Mean of the 7 daily loads. */
  averageDailyLoad: number;
  /** Mean of the 28 daily loads ending today, or null without any load. */
  chronicDailyLoad: number | null;
  monotony: number | null;
  strain: number | null;
  status: MonotonyStatus;
  /** 7-day average daily load against the 28-day average, in percent. */
  acuteChronicChangePercent: number | null;
  /** Number of sessions with load in the last 7 days. */
  sessions: number;
};

export function monotonyStatus(value: number | null): MonotonyStatus {
  if (value === null) return "none";
  if (value >= MONOTONY_CRITICAL) return "high";
  if (value >= MONOTONY_WARNING) return "watch";
  return "varied";
}

/**
 * Build monotony, strain, and acute/chronic daily load from activities that
 * carry a training load. Activities without a load count as zero.
 */
export function buildMonotonySummary(
  activities: readonly ActivitySummary[],
  today: DateKey,
): MonotonySummary {
  const windowStart = addDays(today, -(CHRONIC_DAYS - 1));
  const loadByDay = new Map<DateKey, number>();
  let sessions = 0;
  const weekStart = addDays(today, -(MONOTONY_DAYS - 1));
  for (const activity of activities) {
    if (activity.limited) continue;
    const date = getActivityDateKey(activity);
    if (!date || !isValidDateKey(date) || date < windowStart || date > today) {
      continue;
    }
    const load = activity.trainingLoad;
    if (load === null || !(load > 0)) continue;
    loadByDay.set(date, (loadByDay.get(date) ?? 0) + load);
    if (date >= weekStart) sessions += 1;
  }

  const weekDates = eachDayKey(weekStart, today);
  const days: LoadBalanceDay[] = weekDates.map((date) => ({
    date,
    load: loadByDay.get(date) ?? 0,
  }));
  const weeklyLoad = days.reduce((sum, day) => sum + day.load, 0);
  const averageDailyLoad = weeklyLoad / MONOTONY_DAYS;

  let chronicTotal = 0;
  for (const load of loadByDay.values()) chronicTotal += load;
  const chronicDailyLoad =
    chronicTotal > 0 ? chronicTotal / CHRONIC_DAYS : null;

  let monotony: number | null = null;
  let strain: number | null = null;
  if (weeklyLoad > 0) {
    let variance = 0;
    for (const day of days) {
      variance += (day.load - averageDailyLoad) ** 2;
    }
    variance /= MONOTONY_DAYS;
    const deviation = Math.sqrt(variance);
    const raw = deviation === 0 ? MONOTONY_MAX : averageDailyLoad / deviation;
    monotony = Math.min(MONOTONY_MAX, Math.max(0, raw));
    strain = weeklyLoad * monotony;
  }

  const acuteChronicChangePercent =
    chronicDailyLoad !== null && chronicDailyLoad > 0 && weeklyLoad > 0
      ? ((averageDailyLoad - chronicDailyLoad) / chronicDailyLoad) * 100
      : null;

  return {
    days,
    weeklyLoad,
    averageDailyLoad,
    chronicDailyLoad,
    monotony,
    strain,
    status: monotonyStatus(monotony),
    acuteChronicChangePercent,
    sessions,
  };
}

export function monotonyStatusLabel(status: MonotonyStatus): string {
  switch (status) {
    case "none":
      return "No load";
    case "varied":
      return "Varied";
    case "watch":
      return "Watch";
    case "high":
      return "High";
  }
}

/** Plain-language reading of the monotony and strain values. */
export function describeMonotony(summary: MonotonySummary): string {
  if (summary.monotony === null || summary.strain === null) {
    return "Log sessions with training load to see how varied your week is.";
  }
  if (summary.status === "high") {
    return "Every day carries almost the same load. Mix hard days with easy or rest days.";
  }
  if (summary.status === "watch") {
    return "Weekly load is fairly even. One easier day would add variation.";
  }
  return "Hard and easy days differ enough to support recovery.";
}
