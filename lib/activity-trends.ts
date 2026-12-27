import { getActivityDateKey } from "@/lib/calendar";
import { formatDayShort } from "@/lib/calendar-format";
import {
  addDays,
  dateKeyToUtcMs,
  MIN_DATE_KEY,
  type DateKey,
} from "@/lib/date-keys";
import type { ActivitySummary } from "@/lib/intervals/types";
import type { SportGroupId } from "@/lib/sports";
import {
  formatDistance,
  formatDuration,
  formatElevation,
  formatPace,
  formatSpeed,
  formatSwimPace,
  METERS_PER_MILE,
  type UnitSystem,
} from "@/lib/units";

/** Date ranges offered in a stat trend, in days, ending on the activity date. */
export const TREND_RANGE_OPTIONS = [7, 30, 90, 365] as const;

export type TrendWindowDays = (typeof TREND_RANGE_OPTIONS)[number];

/** Default days of activity history shown in a stat trend, including the activity. */
export const DEFAULT_TREND_WINDOW_DAYS: TrendWindowDays = 90;

export const RPE_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

export const FEEL_OPTIONS = [
  { value: 1, label: "Strong" },
  { value: 2, label: "Good" },
  { value: 3, label: "Normal" },
  { value: 4, label: "Poor" },
  { value: 5, label: "Weak" },
] as const;

export type FeelValue = (typeof FEEL_OPTIONS)[number]["value"];

/** intervals.icu feel label: 1 = Strong ... 5 = Weak. */
export function feelLabel(value: number | null | undefined): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  return FEEL_OPTIONS.find((option) => option.value === rounded)?.label ?? null;
}

export function formatRpe(value: number | null | undefined): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  return rounded >= 1 && rounded <= 10 ? `${rounded}/10` : null;
}

/** Signed form (fitness minus fatigue), such as "+2.4" or "-5.1". */
export function formFromLoad(
  fitness: number | null | undefined,
  fatigue: number | null | undefined,
): number | null {
  if (
    typeof fitness !== "number" ||
    !Number.isFinite(fitness) ||
    fitness <= 0 ||
    typeof fatigue !== "number" ||
    !Number.isFinite(fatigue) ||
    fatigue <= 0
  ) {
    return null;
  }
  return Math.round((fitness - fatigue) * 10) / 10;
}

export function formatSigned(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded.toFixed(1)}`;
}

export const ACTIVITY_TREND_METRICS = [
  "distance",
  "movingTime",
  "speed",
  "heartRate",
  "power",
  "elevation",
  "calories",
  "trainingLoad",
  "intensity",
  "rpe",
  "feel",
  "fitness",
  "fatigue",
  "form",
  "carbsUsed",
  "carbsIngested",
] as const;

export type ActivityTrendMetric = (typeof ACTIVITY_TREND_METRICS)[number];

export type ActivityTrendDescriptor = {
  metric: ActivityTrendMetric;
  label: string;
  colorVar: string;
  /** True for pace, where smaller numbers are faster. */
  lowerIsBetter: boolean;
  pick: (activity: ActivitySummary) => number | null;
};

function positive(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asRpe(value: number | null | undefined): number | null {
  const number = finite(value);
  if (number === null) return null;
  const rounded = Math.round(number);
  return rounded >= 1 && rounded <= 10 ? rounded : null;
}

function asFeel(value: number | null | undefined): number | null {
  const number = finite(value);
  if (number === null) return null;
  const rounded = Math.round(number);
  return rounded >= 1 && rounded <= 5 ? rounded : null;
}

/** intervals.icu stores intensity either as 0.87 or 87.4 depending on the source. */
export function normalizeIntensityPercent(
  value: number | null | undefined,
): number | null {
  const number = positive(value);
  if (number === null) return null;
  return number > 3 ? number : number * 100;
}

const DESCRIPTORS: Record<ActivityTrendMetric, ActivityTrendDescriptor> = {
  distance: {
    metric: "distance",
    label: "Distance",
    colorVar: "--chart-pace",
    lowerIsBetter: false,
    pick: (activity) => positive(activity.distanceMeters),
  },
  movingTime: {
    metric: "movingTime",
    label: "Moving time",
    colorVar: "--chart-tsb",
    lowerIsBetter: false,
    pick: (activity) => positive(activity.movingTimeSeconds),
  },
  speed: {
    metric: "speed",
    label: "Speed",
    colorVar: "--chart-pace",
    lowerIsBetter: false,
    pick: (activity) => positive(activity.averageSpeedMps),
  },
  heartRate: {
    metric: "heartRate",
    label: "Average HR",
    colorVar: "--chart-hr",
    lowerIsBetter: false,
    pick: (activity) => positive(activity.averageHeartRate),
  },
  power: {
    metric: "power",
    label: "Average power",
    colorVar: "--chart-power",
    lowerIsBetter: false,
    pick: (activity) => positive(activity.averageWatts),
  },
  elevation: {
    metric: "elevation",
    label: "Elevation gain",
    colorVar: "--chart-elevation",
    lowerIsBetter: false,
    pick: (activity) => positive(activity.elevationGainMeters),
  },
  calories: {
    metric: "calories",
    label: "Calories",
    colorVar: "--chart-power",
    lowerIsBetter: false,
    pick: (activity) => positive(activity.calories),
  },
  trainingLoad: {
    metric: "trainingLoad",
    label: "Training load",
    colorVar: "--chart-ctl",
    lowerIsBetter: false,
    pick: (activity) => positive(activity.trainingLoad),
  },
  intensity: {
    metric: "intensity",
    label: "Intensity",
    colorVar: "--chart-power",
    lowerIsBetter: false,
    pick: (activity) => normalizeIntensityPercent(activity.intensityPercent),
  },
  rpe: {
    metric: "rpe",
    label: "RPE",
    colorVar: "--chart-power",
    lowerIsBetter: false,
    pick: (activity) => asRpe(activity.rpe),
  },
  feel: {
    metric: "feel",
    label: "Feel",
    colorVar: "--chart-form-positive",
    lowerIsBetter: false,
    pick: (activity) => asFeel(activity.feel),
  },
  fitness: {
    metric: "fitness",
    label: "Fitness",
    colorVar: "--chart-ctl",
    lowerIsBetter: false,
    pick: (activity) => positive(activity.fitness),
  },
  fatigue: {
    metric: "fatigue",
    label: "Fatigue",
    colorVar: "--chart-atl",
    lowerIsBetter: false,
    pick: (activity) => positive(activity.fatigue),
  },
  form: {
    metric: "form",
    label: "Form",
    colorVar: "--chart-tsb",
    lowerIsBetter: false,
    pick: (activity) =>
      formFromLoad(activity.fitness, activity.fatigue),
  },
  carbsUsed: {
    metric: "carbsUsed",
    label: "CHO",
    colorVar: "--chart-steps",
    lowerIsBetter: false,
    pick: (activity) => positive(activity.carbsUsedGrams),
  },
  carbsIngested: {
    metric: "carbsIngested",
    label: "CHO in",
    colorVar: "--chart-temp",
    lowerIsBetter: false,
    pick: (activity) => positive(activity.carbsIngestedGrams),
  },
};

export function getActivityTrendDescriptor(
  metric: ActivityTrendMetric,
): ActivityTrendDescriptor {
  return DESCRIPTORS[metric];
}

/** Unit shown beside a trend value, for example "bpm" or "min/km". */
export function trendMetricUnit(
  metric: ActivityTrendMetric,
  unitSystem: UnitSystem,
  group: SportGroupId,
): string {
  switch (metric) {
    case "distance":
      return unitSystem === "imperial" ? "mi" : "km";
    case "movingTime":
      return "time";
    case "speed":
      if (group === "swim") {
        return unitSystem === "imperial" ? "min/100yd" : "min/100m";
      }
      if (group === "run" || group === "walk") {
        return unitSystem === "imperial" ? "min/mi" : "min/km";
      }
      return unitSystem === "imperial" ? "mph" : "km/h";
    case "heartRate":
      return "bpm";
    case "power":
      return "W";
    case "elevation":
      return unitSystem === "imperial" ? "ft" : "m";
    case "calories":
      return "kcal";
    case "trainingLoad":
    case "fitness":
    case "fatigue":
    case "form":
      return "load";
    case "intensity":
      return "%";
    case "rpe":
      return "/10";
    case "feel":
      return "1–5";
    case "carbsUsed":
    case "carbsIngested":
      return "g";
  }
}

/** Full value label for tooltips and the current-activity summary. */
export function formatTrendValue(
  metric: ActivityTrendMetric,
  value: number,
  unitSystem: UnitSystem,
  group: SportGroupId,
): string {
  switch (metric) {
    case "distance":
      return formatDistance(value, unitSystem);
    case "movingTime":
      return formatDuration(value);
    case "speed": {
      if (group === "swim") return formatSwimPace(100 / value, unitSystem);
      if (group === "run" || group === "walk") {
        return formatPace(1000 / value, unitSystem);
      }
      return formatSpeed(value, unitSystem);
    }
    case "heartRate":
      return `${Math.round(value)} bpm`;
    case "power":
      return `${Math.round(value)} W`;
    case "elevation":
      return formatElevation(value, unitSystem);
    case "calories":
      return `${Math.round(value)} kcal`;
    case "trainingLoad":
      return String(Math.round(value));
    case "intensity":
      return `${Math.round(value)}%`;
    case "rpe":
      return formatRpe(value) ?? `${Math.round(value)}/10`;
    case "feel":
      return feelLabel(value) ?? "—";
    case "fitness":
    case "fatigue":
      return value.toFixed(1);
    case "form":
      return formatSigned(value);
    case "carbsUsed":
    case "carbsIngested":
      return `${Math.round(value)} g`;
  }
}

/** Short value for Y-axis ticks. */
export function formatTrendAxisTick(
  metric: ActivityTrendMetric,
  value: number,
  unitSystem: UnitSystem,
  group: SportGroupId,
): string {
  switch (metric) {
    case "distance": {
      const converted =
        unitSystem === "imperial" ? value / METERS_PER_MILE : value / 1_000;
      return converted >= 10
        ? String(Math.round(converted))
        : converted.toFixed(1).replace(/\.0$/, "");
    }
    case "movingTime":
      return formatDuration(value).replace(/^0:/, "");
    case "speed": {
      if (group === "swim") {
        return formatSwimPace(100 / value, unitSystem).split(" ")[0] ?? "";
      }
      if (group === "run" || group === "walk") {
        return formatPace(1000 / value, unitSystem).split(" ")[0] ?? "";
      }
      return (unitSystem === "imperial" ? value * 2.236_936 : value * 3.6)
        .toFixed(1)
        .replace(/\.0$/, "");
    }
    case "elevation":
      return String(
        Math.round(unitSystem === "imperial" ? value * 3.280_84 : value),
      );
    case "heartRate":
    case "power":
    case "calories":
    case "trainingLoad":
    case "carbsUsed":
    case "carbsIngested":
      return String(Math.round(value));
    case "intensity":
      return `${Math.round(value)}%`;
    case "rpe":
      return String(Math.round(value));
    case "feel":
      return feelLabel(value) ?? "";
    case "fitness":
    case "fatigue":
      return value.toFixed(1);
    case "form":
      return formatSigned(value);
  }
}

export type ActivityTrendPoint = {
  activityId: string;
  activityName: string;
  dateKey: DateKey;
  timeMs: number;
  value: number;
  formatted: string;
  isCurrent: boolean;
};

function activityTimeMs(activity: ActivitySummary): number | null {
  const dateKey = getActivityDateKey(activity);
  if (!dateKey) return null;
  const start = activity.startDateLocal ?? activity.startDate;
  if (start) {
    const trimmed = start.trim();
    // Local timestamps have no zone; parse them in the device zone so the
    // spacing between sessions on the same day stays sensible.
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) return parsed;
  }
  return dateKeyToUtcMs(dateKey);
}

/**
 * Build points for one trend metric from history plus the open activity. The
 * open activity always wins over a stale list entry so an edit shows at once.
 */
export function buildActivityTrendPoints(
  metric: ActivityTrendMetric,
  history: readonly ActivitySummary[],
  current: ActivitySummary,
  unitSystem: UnitSystem,
  group: SportGroupId,
  rangeDays: TrendWindowDays = DEFAULT_TREND_WINDOW_DAYS,
): ActivityTrendPoint[] {
  const descriptor = getActivityTrendDescriptor(metric);
  const anchorDay = getActivityDateKey(current);
  const range = anchorDay ? activityTrendRange(anchorDay, rangeDays) : null;
  const seen = new Map<string, { activity: ActivitySummary; isCurrent: boolean }>();
  for (const activity of history) {
    seen.set(activity.id, { activity, isCurrent: false });
  }
  seen.set(current.id, { activity: current, isCurrent: true });

  const points: ActivityTrendPoint[] = [];
  for (const { activity, isCurrent } of seen.values()) {
    const value = descriptor.pick(activity);
    if (value === null) continue;
    const dateKey = getActivityDateKey(activity);
    if (!dateKey) continue;
    if (range && (dateKey < range.from || dateKey > range.to)) continue;
    const timeMs = activityTimeMs(activity);
    if (timeMs === null) continue;
    points.push({
      activityId: activity.id,
      activityName: activity.name,
      dateKey,
      timeMs,
      value,
      formatted: formatTrendValue(metric, value, unitSystem, group),
      isCurrent,
    });
  }
  return points.sort(
    (a, b) => a.timeMs - b.timeMs || a.activityId.localeCompare(b.activityId),
  );
}

/** Window ending on the activity date, clamped to the proxy range. */
export function activityTrendRange(
  dayKey: DateKey,
  windowDays: TrendWindowDays = DEFAULT_TREND_WINDOW_DAYS,
): {
  from: DateKey;
  to: DateKey;
} {
  const from = addDays(dayKey, -(windowDays - 1));
  return { from: from < MIN_DATE_KEY ? MIN_DATE_KEY : from, to: dayKey };
}

/** Accessible summary of a trend, announced for screen readers. */
export function describeTrend(
  statLabel: string,
  points: readonly ActivityTrendPoint[],
): string {
  if (points.length === 0) return `${statLabel} has no values in this range.`;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  return `${statLabel} trend across ${points.length} ${
    points.length === 1 ? "activity" : "activities"
  } from ${formatDayShort(first.dateKey, true)} (${first.formatted}) to ${formatDayShort(
    last.dateKey,
    true,
  )} (${last.formatted}).`;
}
