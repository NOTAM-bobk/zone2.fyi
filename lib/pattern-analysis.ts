/**
 * Pattern analysis for activity history: grouped distributions (box plots),
 * dynamic histograms, and long-term trends of single activity values, like
 * the RUNALYZE Pattern analysis (formerly ANOVA) and trend tools.
 */
import { getActivityDateKey } from "@/lib/calendar";
import {
  isValidDateKey,
  weekdayOfKey,
  type DateKey,
} from "@/lib/date-keys";
import type { ActivitySummary } from "@/lib/intervals/types";
import {
  getSportGroup,
  SPORT_GROUPS,
  SPORT_GROUP_IDS,
  type SportGroupId,
} from "@/lib/sports";
import {
  distanceUnitLabel,
  formatDurationShort,
  metersToDisplayDistance,
  type UnitSystem,
} from "@/lib/units";

export const PATTERN_METRIC_IDS = [
  "pace",
  "heartRate",
  "distance",
  "duration",
  "load",
  "elevation",
  "cadence",
  "calories",
] as const;
export type PatternMetricId = (typeof PATTERN_METRIC_IDS)[number];

export const PATTERN_METRICS: readonly {
  id: PatternMetricId;
  label: string;
  description: string;
}[] = [
  { id: "pace", label: "Pace", description: "Running pace per kilometre or mile." },
  { id: "heartRate", label: "Heart rate", description: "Average heart rate in bpm." },
  { id: "distance", label: "Distance", description: "Distance per activity." },
  { id: "duration", label: "Duration", description: "Moving time in minutes." },
  { id: "load", label: "Training load", description: "Training load per activity." },
  { id: "elevation", label: "Elevation", description: "Elevation gain per activity." },
  { id: "cadence", label: "Cadence", description: "Average cadence per activity." },
  { id: "calories", label: "Calories", description: "Calories burned per activity." },
];

export const PATTERN_GROUP_IDS = ["weekday", "month", "sport", "distance"] as const;
export type PatternGroupId = (typeof PATTERN_GROUP_IDS)[number];

export const PATTERN_GROUP_OPTIONS: readonly {
  value: PatternGroupId;
  label: string;
}[] = [
  { value: "weekday", label: "Weekday" },
  { value: "month", label: "Month" },
  { value: "sport", label: "Sport" },
  { value: "distance", label: "Distance" },
];

/** Pace only makes sense for running; other metrics work for every sport. */
export function metricSupportsSport(
  metricId: PatternMetricId,
  sport: SportGroupId,
): boolean {
  return metricId === "pace" ? sport === "run" : true;
}

/** Comparable value of one activity for the selected metric, or null. */
export function getPatternValue(
  metricId: PatternMetricId,
  activity: ActivitySummary,
  unitSystem: UnitSystem,
): number | null {
  if (activity.limited) return null;
  switch (metricId) {
    case "pace": {
      if (getSportGroup(activity.type) !== "run") return null;
      const distance = activity.distanceMeters;
      const time = activity.movingTimeSeconds;
      if (distance === null || time === null || distance < 1_000 || time <= 0) {
        return null;
      }
      const perKm = time / (distance / 1_000);
      if (perKm < 150 || perKm > 1_800) return null;
      return unitSystem === "imperial" ? perKm * 1.609344 : perKm;
    }
    case "heartRate": {
      const value = activity.averageHeartRate;
      return value !== null && value >= 40 && value <= 240 ? value : null;
    }
    case "distance": {
      const value = activity.distanceMeters;
      return value !== null && value > 0
        ? metersToDisplayDistance(value, unitSystem)
        : null;
    }
    case "duration": {
      const value = activity.movingTimeSeconds;
      return value !== null && value > 0 ? value / 60 : null;
    }
    case "load": {
      const value = activity.trainingLoad;
      return value !== null && value > 0 ? value : null;
    }
    case "elevation": {
      const value = activity.elevationGainMeters;
      if (value === null || value < 0) return null;
      return unitSystem === "imperial" ? value * 3.280_84 : value;
    }
    case "cadence": {
      const value = activity.averageCadence;
      return value != null && value > 0 ? value : null;
    }
    case "calories": {
      const value = activity.calories;
      return value != null && value > 0 ? value : null;
    }
  }
}

export type PatternRow = {
  activity: ActivitySummary;
  date: DateKey;
  value: number;
  sport: SportGroupId;
};

/** Every activity with a usable value for the metric, oldest first. */
export function buildPatternRows(
  activities: readonly ActivitySummary[],
  metricId: PatternMetricId,
  unitSystem: UnitSystem,
): PatternRow[] {
  const rows: PatternRow[] = [];
  for (const activity of activities) {
    const date = getActivityDateKey(activity);
    if (!date || !isValidDateKey(date)) continue;
    const sport = getSportGroup(activity.type);
    if (!metricSupportsSport(metricId, sport)) continue;
    const value = getPatternValue(metricId, activity, unitSystem);
    if (value === null) continue;
    rows.push({ activity, date, value, sport });
  }
  return rows.sort(
    (a, b) => a.date.localeCompare(b.date) || a.activity.id.localeCompare(b.activity.id),
  );
}

/* -------------------------------------------------------------------------- */
/* Box plot statistics                                                        */
/* -------------------------------------------------------------------------- */

export type BoxPlotSummary = {
  count: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  mean: number;
  lowerWhisker: number;
  upperWhisker: number;
  outliers: number[];
};

/** Linear-interpolated quantile on an ascending array. */
export function quantile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return Number.NaN;
  if (sorted.length === 1) return sorted[0]!;
  const position = Math.min(1, Math.max(0, fraction)) * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const fractionPart = position - lower;
  return sorted[lower]! * (1 - fractionPart) + sorted[upper]! * fractionPart;
}

export function summarizeBoxPlot(values: readonly number[]): BoxPlotSummary | null {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const q1 = quantile(sorted, 0.25);
  const median = quantile(sorted, 0.5);
  const q3 = quantile(sorted, 0.75);
  const iqr = q3 - q1;
  const lowFence = q1 - 1.5 * iqr;
  const highFence = q3 + 1.5 * iqr;
  let lowerWhisker = q1;
  let upperWhisker = q3;
  const outliers: number[] = [];
  let sum = 0;
  for (const value of sorted) {
    sum += value;
    if (value < lowFence || value > highFence) {
      outliers.push(value);
    } else {
      if (value < lowerWhisker) lowerWhisker = value;
      if (value > upperWhisker) upperWhisker = value;
    }
  }
  // Whiskers are the most extreme values inside the fences.
  const inside = sorted.filter((value) => value >= lowFence && value <= highFence);
  lowerWhisker = inside.length > 0 ? inside[0]! : sorted[0]!;
  upperWhisker = inside.length > 0 ? inside[inside.length - 1]! : sorted[sorted.length - 1]!;
  return {
    count: sorted.length,
    min: sorted[0]!,
    q1,
    median,
    q3,
    max: sorted[sorted.length - 1]!,
    mean: sum / sorted.length,
    lowerWhisker,
    upperWhisker,
    outliers,
  };
}

/* -------------------------------------------------------------------------- */
/* Grouping                                                                   */
/* -------------------------------------------------------------------------- */

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export type PatternGroup = {
  key: string;
  label: string;
  values: number[];
  summary: BoxPlotSummary;
};

function weekdayIndex(date: DateKey): number {
  // weekdayOfKey returns 0 = Sunday. Show Monday first.
  return (weekdayOfKey(date) + 6) % 7;
}

function monthLabel(key: string): string {
  const year = key.slice(2, 4);
  const monthIndex = Number(key.slice(5, 7)) - 1;
  return `${MONTH_LABELS[monthIndex] ?? key} ${year}`;
}

function distanceBands(unitSystem: UnitSystem): { id: string; label: string; from: number; to: number }[] {
  if (unitSystem === "imperial") {
    return [
      { id: "d1", label: "< 3.1 mi", from: 0, to: 3.106_86 },
      { id: "d2", label: "3.1–6.2 mi", from: 3.106_86, to: 6.213_71 },
      { id: "d3", label: "6.2–13.1 mi", from: 6.213_71, to: 13.109_4 },
      { id: "d4", label: "13.1–26.2 mi", from: 13.109_4, to: 26.218_8 },
      { id: "d5", label: "26.2+ mi", from: 26.218_8, to: Infinity },
    ];
  }
  return [
    { id: "d1", label: "< 5 km", from: 0, to: 5 },
    { id: "d2", label: "5–10 km", from: 5, to: 10 },
    { id: "d3", label: "10–21.1 km", from: 10, to: 21.0975 },
    { id: "d4", label: "21.1–42.2 km", from: 21.0975, to: 42.195 },
    { id: "d5", label: "42.2+ km", from: 42.195, to: Infinity },
  ];
}

type BucketedRow = { groupKey: string; order: number; label: string; value: number };

function assignGroup(
  row: PatternRow,
  groupBy: PatternGroupId,
  unitSystem: UnitSystem,
): BucketedRow | null {
  if (groupBy === "weekday") {
    const index = weekdayIndex(row.date);
    return {
      groupKey: `wd-${index}`,
      order: index,
      label: WEEKDAY_LABELS[index] ?? "Day",
      value: row.value,
    };
  }
  if (groupBy === "month") {
    const month = row.date.slice(0, 7);
    return { groupKey: `m-${month}`, order: 0, label: monthLabel(month), value: row.value };
  }
  if (groupBy === "sport") {
    return {
      groupKey: `s-${row.sport}`,
      order: SPORT_GROUP_IDS.indexOf(row.sport),
      label: SPORT_GROUPS[row.sport].label,
      value: row.value,
    };
  }
  // Distance bands use the activity distance in display units.
  const km = row.activity.distanceMeters;
  if (km === null || km <= 0) return null;
  const displayDistance = metersToDisplayDistance(km, unitSystem);
  const bands = distanceBands(unitSystem);
  for (let index = 0; index < bands.length; index += 1) {
    const band = bands[index]!;
    if (displayDistance >= band.from && displayDistance < band.to) {
      return {
        groupKey: `band-${band.id}`,
        order: index,
        label: band.label,
        value: row.value,
      };
    }
  }
  return null;
}

const MAX_MONTH_GROUPS = 12;

/** Group rows and summarize each group for box plots and tables. */
export function buildPatternGroups(
  rows: readonly PatternRow[],
  groupBy: PatternGroupId,
  unitSystem: UnitSystem,
): PatternGroup[] {
  const buckets = new Map<string, { order: number; label: string; values: number[] }>();
  for (const row of rows) {
    const assigned = assignGroup(row, groupBy, unitSystem);
    if (!assigned) continue;
    let bucket = buckets.get(assigned.groupKey);
    if (!bucket) {
      bucket = { order: assigned.order, label: assigned.label, values: [] };
      buckets.set(assigned.groupKey, bucket);
    }
    bucket.values.push(assigned.value);
  }
  let entries = [...buckets.entries()].map(([key, bucket]) => ({ key, ...bucket }));
  if (groupBy === "month") {
    entries.sort((a, b) => a.key.localeCompare(b.key));
    entries = entries.slice(-MAX_MONTH_GROUPS);
  } else {
    entries.sort((a, b) => a.order - b.order);
  }
  const groups: PatternGroup[] = [];
  for (const entry of entries) {
    const summary = summarizeBoxPlot(entry.values);
    if (!summary) continue;
    groups.push({
      key: entry.key,
      label: entry.label,
      values: entry.values,
      summary,
    });
  }
  return groups;
}

/* -------------------------------------------------------------------------- */
/* Histogram                                                                  */
/* -------------------------------------------------------------------------- */

export type HistogramBin = {
  from: number;
  to: number;
  count: number;
  /** Bin centre, handy for chart categories. */
  center: number;
};

export type PatternHistogram = {
  bins: HistogramBin[];
  maxCount: number;
  min: number;
  max: number;
  step: number;
};

function niceStep(rawStep: number): number {
  if (!(rawStep > 0) || !Number.isFinite(rawStep)) return 1;
  const exponent = Math.floor(Math.log10(rawStep));
  const magnitude = 10 ** exponent;
  const fraction = rawStep / magnitude;
  let nice: number;
  if (fraction <= 1) nice = 1;
  else if (fraction <= 2) nice = 2;
  else if (fraction <= 2.5) nice = 2.5;
  else if (fraction <= 5) nice = 5;
  else nice = 10;
  return nice * magnitude;
}

/** Dynamic histogram with a clean bin width; at most 14 bins. */
export function buildPatternHistogram(
  values: readonly number[],
  desiredBins = 10,
): PatternHistogram | null {
  const finite = values.filter((value) => Number.isFinite(value));
  if (finite.length === 0) return null;
  let min = Math.min(...finite);
  let max = Math.max(...finite);
  if (max === min) {
    const pad = Math.abs(min) > 0 ? Math.abs(min) * 0.05 : 1;
    min -= pad;
    max += pad;
  }
  const targetBins = Math.min(14, Math.max(3, Math.round(desiredBins)));
  const step = niceStep((max - min) / targetBins);
  const start = Math.floor(min / step) * step;
  const binCount = Math.max(1, Math.ceil((max - start) / step + 1e-9));
  const bins: HistogramBin[] = Array.from({ length: binCount }, (_, index) => {
    const from = start + index * step;
    const to = from + step;
    return { from, to, count: 0, center: from + step / 2 };
  });
  for (const value of finite) {
    let index = Math.floor((value - start) / step);
    if (index >= bins.length) index = bins.length - 1;
    if (index < 0) index = 0;
    bins[index]!.count += 1;
  }
  let maxCount = 0;
  for (const bin of bins) if (bin.count > maxCount) maxCount = bin.count;
  return { bins, maxCount, min, max, step };
}

/* -------------------------------------------------------------------------- */
/* Trend                                                                      */
/* -------------------------------------------------------------------------- */

export type PatternTrendPoint = {
  date: DateKey;
  value: number;
  /** Moving average of the last up to 5 values, null when none. */
  movingAverage: number | null;
};

const TREND_POINT_LIMIT = 180;

export function buildPatternTrend(rows: readonly PatternRow[]): PatternTrendPoint[] {
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  let points: PatternTrendPoint[] = sorted.map((row, index) => {
    const window = sorted.slice(Math.max(0, index - 4), index + 1);
    const average = window.reduce((sum, item) => sum + item.value, 0) / window.length;
    return { date: row.date, value: row.value, movingAverage: average };
  });
  if (points.length > TREND_POINT_LIMIT) {
    const step = points.length / TREND_POINT_LIMIT;
    const sampled: PatternTrendPoint[] = [];
    for (let index = 0; index < TREND_POINT_LIMIT; index += 1) {
      const point = points[Math.min(points.length - 1, Math.floor(index * step))];
      if (point) sampled.push(point);
    }
    points = sampled;
  }
  return points;
}

/* -------------------------------------------------------------------------- */
/* Formatting and insights                                                    */
/* -------------------------------------------------------------------------- */

export function isLowerBetter(metricId: PatternMetricId): boolean {
  return metricId === "pace";
}

function formatPacePerUnit(secondsPerUnit: number, unitSystem: UnitSystem): string {
  const total = Math.max(0, Math.round(secondsPerUnit));
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `${minutes}:${String(secs).padStart(2, "0")} /${
    unitSystem === "imperial" ? "mi" : "km"
  }`;
}

export function formatPatternValue(
  metricId: PatternMetricId,
  value: number,
  unitSystem: UnitSystem,
): string {
  switch (metricId) {
    case "pace":
      return formatPacePerUnit(value, unitSystem);
    case "heartRate":
      return `${Math.round(value)} bpm`;
    case "distance": {
      const unit = distanceUnitLabel(unitSystem);
      return `${value.toFixed(value >= 100 ? 0 : 1)} ${unit}`;
    }
    case "duration":
      return formatDurationShort(value * 60);
    case "load":
      return `${Math.round(value)}`;
    case "elevation": {
      // Values are already in display units (metres or feet).
      const unit = unitSystem === "imperial" ? "ft" : "m";
      return `${Math.round(value).toLocaleString("en-US")} ${unit}`;
    }
    case "cadence":
      return `${Math.round(value)} spm`;
    case "calories":
      return `${Math.round(value)} kcal`;
  }
}

export function formatPatternAxisTick(
  metricId: PatternMetricId,
  value: number,
): string {
  switch (metricId) {
    case "pace": {
      const total = Math.max(0, Math.round(value));
      return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
    }
    case "distance":
      return Number.isInteger(value) ? String(value) : value.toFixed(1);
    case "duration": {
      const minutes = Math.round(value);
      return minutes >= 60 ? `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ""}` : `${minutes}m`;
    }
    case "elevation":
    case "heartRate":
    case "cadence":
    case "calories":
    case "load": {
      if (Math.abs(value) >= 1_000) {
        const thousands = value / 1_000;
        return `${Number.isInteger(thousands) ? thousands : thousands.toFixed(1)}k`;
      }
      return String(Math.round(value));
    }
  }
}

/** Short factual readings from the grouped distributions. */
export function describePatternInsights(
  groups: readonly PatternGroup[],
  metricId: PatternMetricId,
  groupBy: PatternGroupId,
  unitSystem: UnitSystem,
): string[] {
  if (groups.length < 2) return [];
  const lowerIsBetter = isLowerBetter(metricId);
  const byMedian = [...groups].sort((a, b) =>
    lowerIsBetter
      ? a.summary.median - b.summary.median
      : b.summary.median - a.summary.median,
  );
  const best = byMedian[0]!;
  const worst = byMedian[byMedian.length - 1]!;
  const groupWord =
    groupBy === "weekday"
      ? "day"
      : groupBy === "month"
        ? "month"
        : groupBy === "sport"
          ? "sport"
          : "distance band";
  const insights: string[] = [];
  if (best.key !== worst.key && best.summary.median !== worst.summary.median) {
    insights.push(
      `${best.label} has the ${lowerIsBetter ? "fastest" : "highest"} median ${metricIdLabel(metricId)} (${formatPatternValue(
        metricId,
        best.summary.median,
        unitSystem,
      )} across ${best.summary.count} ${best.summary.count === 1 ? "activity" : "activities"}). ${worst.label} is the ${lowerIsBetter ? "slowest" : "lowest"} ${groupWord} at ${formatPatternValue(
        metricId,
        worst.summary.median,
        unitSystem,
      )}.`,
    );
  }
  // Largest typical spread (interquartile range).
  const spreads = groups
    .filter((group) => group.summary.count >= 2)
    .map((group) => ({ group, iqr: group.summary.q3 - group.summary.q1 }));
  if (spreads.length >= 2) {
    spreads.sort((a, b) => b.iqr - a.iqr);
    const widest = spreads[0]!;
    if (widest.iqr > 0) {
      const factor =
        widest.group.summary.median !== 0
          ? (widest.iqr / Math.abs(widest.group.summary.median)) * 100
          : 0;
      if (factor > 0) {
        insights.push(
          `${widest.group.label} has the widest spread: the middle half of sessions sits within ${Math.round(
            factor,
          )}% of its median.`,
        );
      }
    }
  }
  const total = groups.reduce((sum, group) => sum + group.summary.count, 0);
  if (total > 0) {
    insights.push(
      `${total} ${total === 1 ? "activity" : "activities"} in this view, split into ${groups.length} ${groups.length === 1 ? "group" : "groups"}.`,
    );
  }
  return insights.slice(0, 3);
}

function metricIdLabel(metricId: PatternMetricId): string {
  return PATTERN_METRICS.find((metric) => metric.id === metricId)?.label.toLowerCase() ?? "value";
}
