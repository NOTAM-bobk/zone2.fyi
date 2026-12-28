import {
  getActivityDateKey,
  getEventStartKey,
  isWorkoutEvent,
  type DateRange,
} from "@/lib/calendar";
import {
  formatDateRange,
  formatDayMonth,
  formatMonthShortYear,
} from "@/lib/calendar-format";
import {
  addDays,
  addMonthsToKey,
  dateKeyToUtcMs,
  diffDays,
  eachDayKey,
  endOfMonthKey,
  isValidDateKey,
  MIN_DATE_KEY,
  startOfMonthKey,
  startOfWeekKey,
  type DateKey,
} from "@/lib/date-keys";
import {
  feelLabel,
  normalizeIntensityPercent,
} from "@/lib/activity-trends";
import type {
  ActivitySummary,
  CalendarEventSummary,
  WellnessDay,
} from "@/lib/intervals/types";

/**
 * Pure data builders for the dashboard charts and the 7-day athlete
 * insights. They work from activity summaries, calendar events, and wellness
 * days, never from other athletes' data.
 */

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function positive(value: number | null | undefined): number | null {
  const number = finite(value);
  return number !== null && number > 0 ? number : null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/* -------------------------------------------------------------------------- */
/* Completed vs planned                                                       */
/* -------------------------------------------------------------------------- */

export type PlannedActualMetric = "load" | "duration" | "distance";

export type PlannedActualBucket = {
  key: DateKey;
  label: string;
  fullLabel: string;
  completed: number;
  planned: number;
};

export type PlannedActualSeries = {
  metric: PlannedActualMetric;
  granularity: "week" | "month";
  buckets: PlannedActualBucket[];
  totalCompleted: number;
  totalPlanned: number;
  hasPlanned: boolean;
  hasCompleted: boolean;
};

const MAX_BUCKETS = 400;
const MAX_WEEKLY_BUCKETS = 104;

function activityMetric(
  activity: ActivitySummary,
  metric: PlannedActualMetric,
): number {
  if (metric === "load") return activity.trainingLoad ?? 0;
  if (metric === "duration") return activity.movingTimeSeconds ?? 0;
  return activity.distanceMeters ?? 0;
}

function eventPlannedMetric(
  event: CalendarEventSummary,
  metric: PlannedActualMetric,
): number {
  if (metric === "load") return event.plannedLoad ?? 0;
  if (metric === "duration") return event.plannedTimeSeconds ?? 0;
  return event.plannedDistanceMeters ?? 0;
}

/**
 * Weekly (or monthly for very long ranges) completed totals next to planned
 * totals from workout and race events. Events without a target count as 0.
 */
export function buildPlannedActualSeries(input: {
  activities: readonly ActivitySummary[];
  events: readonly CalendarEventSummary[];
  range: DateRange;
  metric: PlannedActualMetric;
  weekStartsOn: 0 | 1;
}): PlannedActualSeries {
  const { activities, events, range, metric, weekStartsOn } = input;
  const empty: PlannedActualSeries = {
    metric,
    granularity: "week",
    buckets: [],
    totalCompleted: 0,
    totalPlanned: 0,
    hasPlanned: false,
    hasCompleted: false,
  };

  const completedItems: { date: DateKey; value: number }[] = [];
  for (const activity of activities) {
    if (activity.limited) continue;
    const date = getActivityDateKey(activity);
    if (!date || date < range.from || date > range.to) continue;
    const value = activityMetric(activity, metric);
    if (!(value > 0)) continue;
    completedItems.push({ date, value });
  }
  const plannedItems: { date: DateKey; value: number }[] = [];
  for (const event of events) {
    if (!isWorkoutEvent(event)) continue;
    const date = getEventStartKey(event);
    if (!date || date < range.from || date > range.to) continue;
    const value = eventPlannedMetric(event, metric);
    if (!(value > 0)) continue;
    plannedItems.push({ date, value });
  }
  if (completedItems.length === 0 && plannedItems.length === 0) return empty;

  const isAllRange = range.from <= MIN_DATE_KEY;
  let startDate: DateKey = range.from;
  if (isAllRange) {
    let earliest: DateKey | null = null;
    for (const item of [...completedItems, ...plannedItems]) {
      if (earliest === null || item.date < earliest) earliest = item.date;
    }
    if (earliest === null) return empty;
    startDate = earliest;
  }

  let granularity: "week" | "month" = "week";
  if (granularity === "week") {
    const weeks =
      Math.floor(
        diffDays(
          startOfWeekKey(range.to, weekStartsOn),
          startOfWeekKey(startDate, weekStartsOn),
        ) / 7,
      ) + 1;
    if (weeks > MAX_WEEKLY_BUCKETS) granularity = "month";
  }

  const keys: DateKey[] = [];
  if (granularity === "week") {
    let cursor = startOfWeekKey(startDate, weekStartsOn);
    const last = startOfWeekKey(range.to, weekStartsOn);
    while (cursor <= last && keys.length < MAX_BUCKETS) {
      keys.push(cursor);
      cursor = addDays(cursor, 7);
    }
  } else {
    let cursor = startOfMonthKey(startDate);
    const last = startOfMonthKey(range.to);
    while (cursor <= last && keys.length < MAX_BUCKETS) {
      keys.push(cursor);
      cursor = addMonthsToKey(cursor, 1);
    }
  }

  const buckets: PlannedActualBucket[] = keys.map((key) => ({
    key,
    label:
      granularity === "week"
        ? formatDayMonth(key)
        : formatMonthShortYear(key),
    fullLabel:
      granularity === "week"
        ? `Week of ${formatDateRange(key, addDays(key, 6))}`
        : formatDateRange(key, endOfMonthKey(key)),
    completed: 0,
    planned: 0,
  }));
  const byKey = new Map<DateKey, PlannedActualBucket>(
    buckets.map((bucket) => [bucket.key, bucket]),
  );
  const bucketKeyFor = (date: DateKey): DateKey =>
    granularity === "week"
      ? startOfWeekKey(date, weekStartsOn)
      : startOfMonthKey(date);

  let totalCompleted = 0;
  let totalPlanned = 0;
  for (const item of completedItems) {
    const bucket = byKey.get(bucketKeyFor(item.date));
    if (!bucket) continue;
    bucket.completed += item.value;
    totalCompleted += item.value;
  }
  for (const item of plannedItems) {
    const bucket = byKey.get(bucketKeyFor(item.date));
    if (!bucket) continue;
    bucket.planned += item.value;
    totalPlanned += item.value;
  }
  for (const bucket of buckets) {
    bucket.completed = Math.round(bucket.completed);
    bucket.planned = Math.round(bucket.planned);
  }

  // Drop leading empty weeks in an all-time view so the chart starts at the
  // first real activity or planned session.
  const trimmed = isAllRange
    ? buckets.filter((bucket, index) => {
        if (bucket.completed > 0 || bucket.planned > 0) return true;
        return buckets.slice(index + 1).some((b) => b.completed > 0 || b.planned > 0);
      })
    : buckets;

  return {
    metric,
    granularity,
    buckets: trimmed,
    totalCompleted: Math.round(totalCompleted),
    totalPlanned: Math.round(totalPlanned),
    hasPlanned: totalPlanned > 0,
    hasCompleted: totalCompleted > 0,
  };
}

/* -------------------------------------------------------------------------- */
/* RPE, feel, and intensity factor                                            */
/* -------------------------------------------------------------------------- */

export type FeelLoadPoint = {
  date: DateKey;
  timeMs: number;
  label: string;
  /** Rolling averages over the trailing window, null when no data. */
  rpe: number | null;
  feel: number | null;
  intensity: number | null;
  /** 0-100 chart values so the three series share one axis. */
  rpeIndex: number | null;
  feelIndex: number | null;
  intensityIndex: number | null;
};

export type FeelLoadSummary = {
  rpe: number | null;
  feel: number | null;
  feelLabel: string | null;
  intensity: number | null;
  count: number;
};

export type FeelLoadSeries = {
  windowDays: number;
  points: FeelLoadPoint[];
  summary: FeelLoadSummary | null;
};

type DailyEffort = {
  rpeSum: number;
  rpeCount: number;
  feelSum: number;
  feelCount: number;
  intensitySum: number;
  intensityCount: number;
};

function validRpe(value: number | null | undefined): number | null {
  const number = finite(value);
  if (number === null) return null;
  const rounded = Math.round(number);
  return rounded >= 1 && rounded <= 10 ? rounded : null;
}

function validFeel(value: number | null | undefined): number | null {
  const number = finite(value);
  if (number === null) return null;
  const rounded = Math.round(number);
  return rounded >= 1 && rounded <= 5 ? rounded : null;
}

/**
 * Trailing-window averages of RPE, feel, and intensity factor (FTP or
 * threshold pace share). Each day's value is the mean of its activities, so
 * two sessions on one day do not outweigh a single session on another day.
 */
export function buildFeelLoadSeries(input: {
  activities: readonly ActivitySummary[];
  range: DateRange;
  windowDays?: number;
}): FeelLoadSeries {
  const windowDays = Math.max(1, Math.min(28, Math.floor(input.windowDays ?? 7)));
  const { activities, range } = input;
  const computeFrom = addDays(range.from, -(windowDays - 1));
  const daily = new Map<DateKey, DailyEffort>();
  let activityCount = 0;

  for (const activity of activities) {
    if (activity.limited) continue;
    const date = getActivityDateKey(activity);
    if (!date || date < computeFrom || date > range.to) continue;
    const rpe = validRpe(activity.rpe);
    const feel = validFeel(activity.feel);
    const intensity = normalizeIntensityPercent(activity.intensityPercent);
    if (rpe === null && feel === null && intensity === null) continue;
    if (date >= range.from) activityCount += 1;
    const entry = daily.get(date) ?? {
      rpeSum: 0,
      rpeCount: 0,
      feelSum: 0,
      feelCount: 0,
      intensitySum: 0,
      intensityCount: 0,
    };
    if (rpe !== null) {
      entry.rpeSum += rpe;
      entry.rpeCount += 1;
    }
    if (feel !== null) {
      entry.feelSum += feel;
      entry.feelCount += 1;
    }
    if (intensity !== null) {
      entry.intensitySum += intensity;
      entry.intensityCount += 1;
    }
    daily.set(date, entry);
  }
  if (daily.size === 0) {
    return { windowDays, points: [], summary: null };
  }

  const points: FeelLoadPoint[] = [];
  for (const date of eachDayKey(range.from, range.to)) {
    let rpeSum = 0;
    let rpeDays = 0;
    let feelSum = 0;
    let feelDays = 0;
    let intensitySum = 0;
    let intensityDays = 0;
    for (let offset = 0; offset < windowDays; offset += 1) {
      const entry = daily.get(addDays(date, -offset));
      if (!entry) continue;
      if (entry.rpeCount > 0) {
        rpeSum += entry.rpeSum / entry.rpeCount;
        rpeDays += 1;
      }
      if (entry.feelCount > 0) {
        feelSum += entry.feelSum / entry.feelCount;
        feelDays += 1;
      }
      if (entry.intensityCount > 0) {
        intensitySum += entry.intensitySum / entry.intensityCount;
        intensityDays += 1;
      }
    }
    if (rpeDays === 0 && feelDays === 0 && intensityDays === 0) continue;
    const rpe = rpeDays > 0 ? round1(rpeSum / rpeDays) : null;
    const feel = feelDays > 0 ? round1(feelSum / feelDays) : null;
    const intensity =
      intensityDays > 0 ? round1(intensitySum / intensityDays) : null;
    points.push({
      date,
      timeMs: dateKeyToUtcMs(date),
      label: formatDayMonth(date),
      rpe,
      feel,
      intensity,
      rpeIndex: rpe !== null ? round1(rpe * 10) : null,
      feelIndex: feel !== null ? round1((6 - feel) * 20) : null,
      intensityIndex: intensity,
    });
  }

  let summary: FeelLoadSummary | null = null;
  const last = points[points.length - 1];
  if (last && activityCount > 0) {
    summary = {
      rpe: last.rpe,
      feel: last.feel,
      feelLabel: last.feel !== null ? feelLabel(last.feel) : null,
      intensity: last.intensity,
      count: activityCount,
    };
  }
  return { windowDays, points, summary };
}

/* -------------------------------------------------------------------------- */
/* Recovery                                                                   */
/* -------------------------------------------------------------------------- */

export type RecoveryPoint = {
  date: DateKey;
  timeMs: number;
  label: string;
  hrv: number | null;
  restingHr: number | null;
  sleepHours: number | null;
};

export type RecoveryMetricSummary = {
  /** Latest trailing 7-day average. */
  average: number | null;
  /** Mean of the 28 days before the latest 7-day window. */
  baseline: number | null;
};

export type RecoverySeries = {
  points: RecoveryPoint[];
  summary: {
    hrv: RecoveryMetricSummary;
    restingHr: RecoveryMetricSummary;
    sleepHours: RecoveryMetricSummary;
  } | null;
  hasData: boolean;
};

const RECOVERY_WINDOW_DAYS = 7;
const RECOVERY_BASELINE_DAYS = 28;

/**
 * Daily 7-day rolling averages for HRV, resting heart rate, and sleep hours,
 * plus the latest average against the 4-week baseline before it. Days without
 * wearable data stay out of the chart.
 */
export function buildRecoverySeries(input: {
  wellness: readonly WellnessDay[];
  range: DateRange;
}): RecoverySeries {
  const { wellness, range } = input;
  const byDate = new Map<DateKey, WellnessDay>();
  for (const day of wellness) {
    if (!isValidDateKey(day.date)) continue;
    byDate.set(day.date, day);
  }
  if (byDate.size === 0) {
    return {
      points: [],
      summary: null,
      hasData: false,
    };
  }

  const metricValue = (
    day: WellnessDay | undefined,
    key: "hrv" | "restingHr" | "sleepHours",
  ): number | null => {
    if (!day) return null;
    if (key === "hrv") return positive(day.hrv);
    if (key === "restingHr") return positive(day.restingHeartRate);
    const sleep = positive(day.sleepSeconds);
    return sleep !== null ? sleep / 3_600 : null;
  };

  const rolling = (
    date: DateKey,
    key: "hrv" | "restingHr" | "sleepHours",
  ): number | null => {
    let sum = 0;
    let count = 0;
    for (let offset = 0; offset < RECOVERY_WINDOW_DAYS; offset += 1) {
      const value = metricValue(byDate.get(addDays(date, -offset)), key);
      if (value === null) continue;
      sum += value;
      count += 1;
    }
    return count > 0 ? round1(sum / count) : null;
  };

  const points: RecoveryPoint[] = [];
  for (const date of eachDayKey(range.from, range.to)) {
    if (!byDate.has(date)) continue;
    const hrv = rolling(date, "hrv");
    const restingHr = rolling(date, "restingHr");
    const sleepHours = rolling(date, "sleepHours");
    if (hrv === null && restingHr === null && sleepHours === null) continue;
    points.push({
      date,
      timeMs: dateKeyToUtcMs(date),
      label: formatDayMonth(date),
      hrv,
      restingHr,
      sleepHours,
    });
  }
  const last = points[points.length - 1];
  if (!last) {
    return { points, summary: null, hasData: false };
  }

  const baseline = (
    key: "hrv" | "restingHr" | "sleepHours",
  ): number | null => {
    let sum = 0;
    let count = 0;
    for (let offset = RECOVERY_WINDOW_DAYS; offset < RECOVERY_WINDOW_DAYS + RECOVERY_BASELINE_DAYS; offset += 1) {
      const value = metricValue(byDate.get(addDays(last.date, -offset)), key);
      if (value === null) continue;
      sum += value;
      count += 1;
    }
    return count >= 3 ? round1(sum / count) : null;
  };

  const summary = {
    hrv: { average: last.hrv, baseline: baseline("hrv") },
    restingHr: { average: last.restingHr, baseline: baseline("restingHr") },
    sleepHours: {
      average: last.sleepHours,
      baseline: baseline("sleepHours"),
    },
  };
  return {
    points,
    summary,
    hasData: points.some(
      (point) =>
        point.hrv !== null ||
        point.restingHr !== null ||
        point.sleepHours !== null,
    ),
  };
}

/* -------------------------------------------------------------------------- */
/* Race reports                                                               */
/* -------------------------------------------------------------------------- */

export type RaceReportStatus = "completed" | "upcoming" | "missed";

export type RaceReport = {
  eventId: string;
  name: string;
  date: DateKey;
  category: string;
  type: string | null;
  plannedDistanceMeters: number | null;
  plannedTimeSeconds: number | null;
  status: RaceReportStatus;
  /** Days from today to the race. Negative after the race. */
  daysAway: number;
  activityId: string | null;
  activityName: string | null;
  actualDistanceMeters: number | null;
  actualTimeSeconds: number | null;
  actualLoad: number | null;
  averageHeartRate: number | null;
  /** Form (CTL − ATL) on the race day, when wellness data exists. */
  form: number | null;
  /** Share of the race distance or time completed, when both exist. */
  completionPercent: number | null;
};

/**
 * Races in the date range. Matched activities are paired by id, by the race
 * flag on the same day, or by name on the same day. Past races with no
 * matching activity show as missed; future ones show a countdown.
 */
export function buildRaceReports(input: {
  events: readonly CalendarEventSummary[];
  activities: readonly ActivitySummary[];
  wellness: readonly WellnessDay[];
  range: DateRange;
  today: DateKey;
}): RaceReport[] {
  const { events, activities, wellness, range, today } = input;
  const activitiesByDate = new Map<DateKey, ActivitySummary[]>();
  for (const activity of activities) {
    if (activity.limited) continue;
    const date = getActivityDateKey(activity);
    if (!date) continue;
    const list = activitiesByDate.get(date);
    if (list) list.push(activity);
    else activitiesByDate.set(date, [activity]);
  }
  const wellnessByDate = new Map<DateKey, WellnessDay>();
  for (const day of wellness) {
    if (isValidDateKey(day.date)) wellnessByDate.set(day.date, day);
  }

  const reports: RaceReport[] = [];
  for (const event of events) {
    if (!event.category.startsWith("RACE")) continue;
    const date = getEventStartKey(event);
    if (!date || date < range.from || date > range.to) continue;
    const candidates = activitiesByDate.get(date) ?? [];
    const matched =
      candidates.find((activity) => activity.pairedEventId === event.id) ??
      candidates.find(
        (activity) =>
          activity.name.trim().toLowerCase() === event.name.trim().toLowerCase(),
      ) ??
      null;
    const status: RaceReportStatus = matched
      ? "completed"
      : date >= today
        ? "upcoming"
        : "missed";
    const day = wellnessByDate.get(date);
    const form =
      day &&
      day.ctl !== null &&
      day.atl !== null &&
      Number.isFinite(day.ctl) &&
      Number.isFinite(day.atl)
        ? round1(day.ctl - day.atl)
        : null;
    let completionPercent: number | null = null;
    if (matched) {
      if (
        event.plannedDistanceMeters !== null &&
        event.plannedDistanceMeters > 0 &&
        matched.distanceMeters !== null
      ) {
        completionPercent = Math.round(
          (matched.distanceMeters / event.plannedDistanceMeters) * 100,
        );
      } else if (
        event.plannedTimeSeconds !== null &&
        event.plannedTimeSeconds > 0 &&
        matched.movingTimeSeconds !== null
      ) {
        completionPercent = Math.round(
          (matched.movingTimeSeconds / event.plannedTimeSeconds) * 100,
        );
      }
    }
    reports.push({
      eventId: event.id,
      name: event.name,
      date,
      category: event.category,
      type: event.type,
      plannedDistanceMeters: event.plannedDistanceMeters,
      plannedTimeSeconds: event.plannedTimeSeconds,
      status,
      daysAway: diffDays(date, today),
      activityId: matched?.id ?? null,
      activityName: matched?.name ?? null,
      actualDistanceMeters: matched?.distanceMeters ?? null,
      actualTimeSeconds: matched?.movingTimeSeconds ?? null,
      actualLoad: matched?.trainingLoad ?? null,
      averageHeartRate: matched?.averageHeartRate ?? null,
      form,
      completionPercent,
    });
  }
  return reports.sort((a, b) => a.date.localeCompare(b.date));
}
