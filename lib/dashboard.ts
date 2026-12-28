import { z } from "zod";
import type { DateRange } from "@/lib/calendar";
import { formatDateRange } from "@/lib/calendar-format";
import {
  addDays,
  addMonthsToKey,
  diffDays,
  isValidDateKey,
  MIN_DATE_KEY,
  type DateKey,
} from "@/lib/date-keys";

/**
 * Customizable athlete dashboard: which charts are shown, their order and
 * size, and the date range. Config stays in this browser only.
 */

export const DASHBOARD_STORAGE_KEY = "splitline:dashboard:v1";
export const DASHBOARD_CHANGE_EVENT = "splitline:dashboard-changed";
export const DASHBOARD_MAX_CHARTS = 12;

export const DASHBOARD_CHART_TYPES = [
  "fitness-form",
  "load-planned",
  "duration-planned",
  "distance-planned",
  "time-in-zones",
  "power-profile",
  "pace-profile",
  "volume-by-sport",
  "feel-load",
  "recovery",
  "race-reports",
] as const;
export type DashboardChartType = (typeof DASHBOARD_CHART_TYPES)[number];

export const DASHBOARD_SIZES = ["half", "full"] as const;
export type DashboardChartSize = (typeof DASHBOARD_SIZES)[number];

export type DashboardChartMeta = {
  type: DashboardChartType;
  title: string;
  description: string;
  defaultSize: DashboardChartSize;
  /** True when the chart compares two periods and offers a comparison line. */
  needsCurves?: boolean;
};

/** Focused chart catalogue. Eleven types, each one earned. */
export const DASHBOARD_CHART_CATALOG: readonly DashboardChartMeta[] = [
  {
    type: "fitness-form",
    title: "Fitness and form",
    description: "Fitness (CTL), fatigue (ATL), form (TSB), and the plan ahead.",
    defaultSize: "full",
  },
  {
    type: "load-planned",
    title: "Training load: done vs planned",
    description: "Weekly completed load next to planned load from your calendar.",
    defaultSize: "half",
  },
  {
    type: "duration-planned",
    title: "Duration: done vs planned",
    description: "Weekly training time next to the time planned for each week.",
    defaultSize: "half",
  },
  {
    type: "distance-planned",
    title: "Distance: done vs planned",
    description: "Weekly distance next to the distance planned for each week.",
    defaultSize: "half",
  },
  {
    type: "time-in-zones",
    title: "Time in zones",
    description: "Heart rate, power, and pace zone totals for the range.",
    defaultSize: "half",
  },
  {
    type: "power-profile",
    title: "Power profile",
    description: "Best power by duration against the period before it.",
    defaultSize: "full",
    needsCurves: true,
  },
  {
    type: "pace-profile",
    title: "Pace profile",
    description: "Fastest times by distance against the period before it.",
    defaultSize: "full",
    needsCurves: true,
  },
  {
    type: "volume-by-sport",
    title: "Volume by sport",
    description: "Training time each week split by sport.",
    defaultSize: "half",
  },
  {
    type: "feel-load",
    title: "RPE, feel, and intensity",
    description: "7-day trends for effort, how you felt, and intensity factor.",
    defaultSize: "half",
  },
  {
    type: "recovery",
    title: "Recovery",
    description: "7-day HRV, resting heart rate, and sleep against your baseline.",
    defaultSize: "half",
  },
  {
    type: "race-reports",
    title: "Race reports",
    description: "Races in the range with result or countdown and form on the day.",
    defaultSize: "full",
  },
];

const META_BY_TYPE: Record<DashboardChartType, DashboardChartMeta> = Object.fromEntries(
  DASHBOARD_CHART_CATALOG.map((item) => [item.type, item]),
) as Record<DashboardChartType, DashboardChartMeta>;

export function dashboardChartMeta(type: DashboardChartType): DashboardChartMeta {
  return META_BY_TYPE[type];
}

export function isDashboardChartType(value: unknown): value is DashboardChartType {
  return (
    typeof value === "string" &&
    (DASHBOARD_CHART_TYPES as readonly string[]).includes(value)
  );
}

export type DashboardChart = {
  id: string;
  type: DashboardChartType;
  size: DashboardChartSize;
};

export type DashboardConfig = { charts: DashboardChart[] };

export const dashboardConfigSchema = z
  .object({
    charts: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/),
            type: z.enum(DASHBOARD_CHART_TYPES),
            size: z.enum(DASHBOARD_SIZES),
          })
          .strict(),
      )
      .max(40),
  })
  .strict();

/** Default view: the charts most athletes check first. */
export function createDefaultDashboardConfig(): DashboardConfig {
  return {
    charts: [
      { id: "fitness-form", type: "fitness-form", size: "full" },
      { id: "load-planned", type: "load-planned", size: "half" },
      { id: "time-in-zones", type: "time-in-zones", size: "half" },
      { id: "feel-load", type: "feel-load", size: "half" },
      { id: "recovery", type: "recovery", size: "half" },
    ],
  };
}

/**
 * Keep one entry per chart type, unique ids, valid types and sizes, and no
 * more than DASHBOARD_MAX_CHARTS. An empty chart list is a valid dashboard.
 */
export function cleanDashboardConfig(config: DashboardConfig): DashboardConfig {
  const seenIds = new Set<string>();
  const seenTypes = new Set<DashboardChartType>();
  const charts: DashboardChart[] = [];
  for (const chart of config.charts) {
    if (!isDashboardChartType(chart.type)) continue;
    if (!DASHBOARD_SIZES.includes(chart.size)) continue;
    if (seenTypes.has(chart.type)) continue;
    if (seenIds.has(chart.id)) continue;
    seenIds.add(chart.id);
    seenTypes.add(chart.type);
    charts.push({ id: chart.id, type: chart.type, size: chart.size });
    if (charts.length >= DASHBOARD_MAX_CHARTS) break;
  }
  return { charts };
}

/** Parse a saved dashboard config. Corrupt data falls back to the default. */
export function parseDashboardConfig(raw: string | null): DashboardConfig {
  if (!raw) return createDefaultDashboardConfig();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return createDefaultDashboardConfig();
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !Array.isArray((parsed as { charts?: unknown }).charts)
  ) {
    return createDefaultDashboardConfig();
  }
  const rawCharts = (parsed as { charts: unknown[] }).charts;
  const valid: DashboardChart[] = [];
  for (const item of rawCharts) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== "string" || !/^[a-zA-Z0-9_-]{1,48}$/.test(record.id)) {
      continue;
    }
    if (!isDashboardChartType(record.type)) continue;
    const size: DashboardChartSize =
      record.size === "full" ? "full" : "half";
    valid.push({ id: record.id, type: record.type, size });
  }
  return cleanDashboardConfig({ charts: valid });
}

export function serializeDashboardConfig(config: DashboardConfig): string {
  return JSON.stringify(cleanDashboardConfig(config));
}

export function createDashboardChartId(
  config: DashboardConfig,
  type: DashboardChartType,
): string {
  const taken = new Set(config.charts.map((chart) => chart.id));
  if (!taken.has(type)) return type;
  for (let attempt = 1; attempt < 100; attempt += 1) {
    const id = `${type}-${attempt}`;
    if (!taken.has(id)) return id;
  }
  return `${type}-${Date.now().toString(36)}`;
}

/** Add a chart type once. Returns the same config when it exists or is full. */
export function addDashboardChart(
  config: DashboardConfig,
  type: DashboardChartType,
): DashboardConfig {
  if (!isDashboardChartType(type)) return config;
  if (config.charts.length >= DASHBOARD_MAX_CHARTS) return config;
  if (config.charts.some((chart) => chart.type === type)) return config;
  return {
    charts: [
      ...config.charts,
      {
        id: createDashboardChartId(config, type),
        type,
        size: dashboardChartMeta(type).defaultSize,
      },
    ],
  };
}

export function removeDashboardChart(
  config: DashboardConfig,
  id: string,
): DashboardConfig {
  return { charts: config.charts.filter((chart) => chart.id !== id) };
}

export function moveDashboardChart(
  config: DashboardConfig,
  id: string,
  direction: -1 | 1,
): DashboardConfig {
  const charts = [...config.charts];
  const index = charts.findIndex((chart) => chart.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= charts.length) return config;
  [charts[index], charts[target]] = [charts[target]!, charts[index]!];
  return { charts };
}

export function setDashboardChartSize(
  config: DashboardConfig,
  id: string,
  size: DashboardChartSize,
): DashboardConfig {
  return {
    charts: config.charts.map((chart) =>
      chart.id === id ? { ...chart, size } : chart,
    ),
  };
}

export function resetDashboardConfig(): DashboardConfig {
  return createDefaultDashboardConfig();
}

/* -------------------------------------------------------------------------- */
/* Date range                                                                 */
/* -------------------------------------------------------------------------- */

export const DASHBOARD_RANGE_IDS = [
  "30d",
  "90d",
  "6m",
  "1y",
  "all",
  "custom",
] as const;
export type DashboardRangeId = (typeof DASHBOARD_RANGE_IDS)[number];

export const DASHBOARD_RANGE_OPTIONS: readonly {
  value: DashboardRangeId;
  label: string;
}[] = [
  { value: "30d", label: "30d" },
  { value: "90d", label: "90d" },
  { value: "6m", label: "6 mo" },
  { value: "1y", label: "1 yr" },
  { value: "all", label: "All" },
  { value: "custom", label: "Custom" },
];

export type DashboardRangeSelection = {
  preset: DashboardRangeId;
  /** Custom range start (YYYY-MM-DD), used when preset is "custom". */
  from?: DateKey | null;
  /** Custom range end (YYYY-MM-DD), used when preset is "custom". */
  to?: DateKey | null;
};

/**
 * Resolve the selected range to inclusive date keys ending no later than
 * today. A custom range with a bad or reversed order falls back to 90 days.
 */
export function resolveDashboardRange(
  selection: DashboardRangeSelection,
  today: DateKey,
): DateRange {
  const preset = selection.preset;
  const fallback = (): DateRange => ({ from: addDays(today, -89), to: today });
  if (preset === "custom") {
    const from = selection.from ?? null;
    const to = selection.to ?? null;
    if (!from || !to || !isValidDateKey(from) || !isValidDateKey(to)) {
      return fallback();
    }
    let start: DateKey = from < MIN_DATE_KEY ? MIN_DATE_KEY : from;
    let end: DateKey = to > today ? today : to;
    if (start > end) [start, end] = [end, start];
    if (end > today) end = today;
    if (start > end) return fallback();
    return { from: start, to: end };
  }
  let from: DateKey;
  if (preset === "30d") from = addDays(today, -29);
  else if (preset === "90d") from = addDays(today, -89);
  else if (preset === "6m") from = addMonthsToKey(today, -6);
  else if (preset === "1y") from = addMonthsToKey(today, -12);
  else from = MIN_DATE_KEY;
  if (from > today) from = today;
  return { from, to: today };
}

/** Same-length window right before the range, for profile comparisons. */
export function previousPeriodRange(range: DateRange): DateRange | null {
  if (range.from <= MIN_DATE_KEY) return null;
  const days = diffDays(range.to, range.from) + 1;
  if (days < 1) return null;
  const to = addDays(range.from, -1);
  const from = addDays(to, -(days - 1));
  if (from < MIN_DATE_KEY) return null;
  return { from, to };
}

/** Curve spec string for the athlete curve API. */
export function dashboardCurveSpec(range: DateRange): string {
  return range.from <= MIN_DATE_KEY
    ? "all"
    : `r.${range.from}.${range.to}`;
}

export function formatDashboardRangeLabel(range: DateRange): string {
  return range.from <= MIN_DATE_KEY
    ? `All time to ${formatDateRange(range.to, range.to)}`
    : formatDateRange(range.from, range.to);
}
