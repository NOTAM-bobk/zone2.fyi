import { z } from "zod";
import type { SportGroupId } from "@/lib/sports";

/**
 * Athlete changes to the activity summary, chart layout per sport, and their
 * own panels on activity detail tabs. Stored in this browser only.
 */
export const ACTIVITY_LAYOUT_STORAGE_KEY = "splitline:activity-layout:v1";
export const ACTIVITY_LAYOUT_CHANGE_EVENT = "splitline:activity-layout-changed";

export const SUMMARY_LAYOUT_STYLES = ["row", "grid", "compact"] as const;
export type SummaryLayoutStyle = (typeof SUMMARY_LAYOUT_STYLES)[number];

export const SUMMARY_LAYOUT_OPTIONS: readonly {
  value: SummaryLayoutStyle;
  label: string;
}[] = [
  { value: "row", label: "Row" },
  { value: "grid", label: "Grid" },
  { value: "compact", label: "Compact" },
];

/** Tabs a custom panel can be placed on. "custom" adds a My panels tab. */
export const ACTIVITY_PANEL_TABS = [
  "timeline",
  "analysis",
  "splits",
  "route",
  "data",
  "custom",
] as const;
export type ActivityPanelTab = (typeof ACTIVITY_PANEL_TABS)[number];

export const ACTIVITY_PANEL_TAB_OPTIONS: readonly {
  value: ActivityPanelTab;
  label: string;
}[] = [
  { value: "timeline", label: "Timeline" },
  { value: "analysis", label: "Analysis" },
  { value: "splits", label: "Splits" },
  { value: "route", label: "Route & weather" },
  { value: "data", label: "Data" },
  { value: "custom", label: "My panels tab" },
];

export const CUSTOM_PANEL_KINDS = ["stats", "stream", "note"] as const;
export type CustomPanelKind = (typeof CUSTOM_PANEL_KINDS)[number];

export const CUSTOM_PANEL_KIND_OPTIONS: readonly {
  value: CustomPanelKind;
  label: string;
  hint: string;
}[] = [
  {
    value: "stats",
    label: "Stat tiles",
    hint: "Pick activity fields to show as a row of figures.",
  },
  {
    value: "stream",
    label: "Stream chart",
    hint: "A small trend line for one recorded stream with average and peak.",
  },
  {
    value: "note",
    label: "Text",
    hint: "Your own notes or cues for this activity.",
  },
];

export const CUSTOM_PANEL_STREAMS = [
  "watts",
  "heartrate",
  "speed",
  "cadence",
  "altitude",
  "temp",
] as const;
export type CustomPanelStream = (typeof CUSTOM_PANEL_STREAMS)[number];

export const CUSTOM_PANEL_STREAM_OPTIONS: readonly {
  value: CustomPanelStream;
  label: string;
}[] = [
  { value: "watts", label: "Power" },
  { value: "heartrate", label: "Heart rate" },
  { value: "speed", label: "Pace / speed" },
  { value: "cadence", label: "Cadence" },
  { value: "altitude", label: "Elevation" },
  { value: "temp", label: "Temperature" },
];

export const CUSTOM_PANEL_FIELDS = [
  { id: "distance", label: "Distance" },
  { id: "movingTime", label: "Moving time" },
  { id: "elapsedTime", label: "Elapsed time" },
  { id: "elevationGain", label: "Elevation gain" },
  { id: "avgSpeed", label: "Avg pace / speed" },
  { id: "maxSpeed", label: "Max speed" },
  { id: "avgHeartRate", label: "Avg heart rate" },
  { id: "maxHeartRate", label: "Max heart rate" },
  { id: "avgPower", label: "Avg power" },
  { id: "weightedPower", label: "Normalized power" },
  { id: "maxPower", label: "Max power" },
  { id: "avgCadence", label: "Avg cadence" },
  { id: "calories", label: "Calories" },
  { id: "trainingLoad", label: "Training load" },
  { id: "intensity", label: "Intensity" },
  { id: "rpe", label: "RPE" },
  { id: "feel", label: "Feel" },
  { id: "fitness", label: "Fitness" },
  { id: "fatigue", label: "Fatigue" },
  { id: "decoupling", label: "Decoupling" },
  { id: "streamAvgPower", label: "Stream avg power" },
  { id: "streamMaxPower", label: "Stream max power" },
  { id: "streamAvgHr", label: "Stream avg HR" },
  { id: "streamMaxHr", label: "Stream max HR" },
  { id: "streamAvgCadence", label: "Stream avg cadence" },
  { id: "streamMaxCadence", label: "Stream max cadence" },
  { id: "streamMaxSpeed", label: "Stream max speed" },
  { id: "streamMinAltitude", label: "Stream low point" },
  { id: "streamMaxAltitude", label: "Stream high point" },
  { id: "streamAvgTemp", label: "Stream avg temperature" },
] as const;

export type CustomPanelFieldId = (typeof CUSTOM_PANEL_FIELDS)[number]["id"];

const FIELD_IDS = new Set<string>(CUSTOM_PANEL_FIELDS.map((field) => field.id));

/**
 * Stream chart panels. The first six are the classic streams; the last four
 * are optional channels (torque and CORE sensor metrics) that only show when
 * the activity recorded them (or torque can be estimated on a ride).
 */
export const CHART_PANEL_IDS = [
  "power",
  "heartrate",
  "speed",
  "cadence",
  "elevation",
  "temp",
  "torque",
  "coreTemp",
  "skinTemp",
  "heatStrain",
] as const;
export type ChartPanelId = (typeof CHART_PANEL_IDS)[number];

export const CHART_PANEL_LABELS: Record<ChartPanelId, string> = {
  power: "Power",
  heartrate: "Heart rate",
  speed: "Pace / speed",
  cadence: "Cadence",
  elevation: "Elevation",
  temp: "Temperature",
  torque: "Torque",
  coreTemp: "Core temperature",
  skinTemp: "Skin temperature",
  heatStrain: "Heat strain index",
};

export const CHART_LAYOUT_SPORTS = ["run", "ride", "swim", "other"] as const;
export type ChartLayoutSport = (typeof CHART_LAYOUT_SPORTS)[number];

export const CHART_LAYOUT_SPORT_OPTIONS: readonly {
  value: ChartLayoutSport;
  label: string;
}[] = [
  { value: "run", label: "Run" },
  { value: "ride", label: "Ride" },
  { value: "swim", label: "Swim" },
  { value: "other", label: "Other" },
];

export const CHART_LAYOUT_HEIGHTS = ["compact", "regular", "tall"] as const;
export type ChartLayoutHeight = (typeof CHART_LAYOUT_HEIGHTS)[number];

export const CHART_LAYOUT_HEIGHT_OPTIONS: readonly {
  value: ChartLayoutHeight;
  label: string;
}[] = [
  { value: "compact", label: "Compact" },
  { value: "regular", label: "Regular" },
  { value: "tall", label: "Tall" },
];

export type SportChartLayout = {
  /** Full preferred order; missing ids are appended in the default order. */
  order: ChartPanelId[];
  hidden: ChartPanelId[];
  height: ChartLayoutHeight;
};

export function isChartPanelId(value: unknown): value is ChartPanelId {
  return (
    typeof value === "string" &&
    (CHART_PANEL_IDS as readonly string[]).includes(value)
  );
}

/** Unknown and repeated channel ids are dropped, not treated as an error. */
const chartPanelListSchema = z
  .array(z.string().max(40))
  .max(60)
  .default([])
  .transform((items) => [...new Set(items.filter(isChartPanelId))]);

export const sportChartLayoutSchema = z
  .object({
    order: chartPanelListSchema,
    hidden: chartPanelListSchema,
    height: z.enum(CHART_LAYOUT_HEIGHTS).default("regular").catch("regular"),
  })
  .strict();

// Each sport is parsed on its own: one bad entry does not reset the rest,
// and unknown sport keys are dropped.
const chartsSchema = z
  .object({
    run: sportChartLayoutSchema.optional().catch(undefined),
    ride: sportChartLayoutSchema.optional().catch(undefined),
    swim: sportChartLayoutSchema.optional().catch(undefined),
    other: sportChartLayoutSchema.optional().catch(undefined),
  })
  .default({})
  .transform((charts) => {
    const cleaned: Partial<Record<ChartLayoutSport, SportChartLayout>> = {};
    for (const sport of CHART_LAYOUT_SPORTS) {
      const entry = charts[sport];
      if (entry) cleaned[sport] = entry;
    }
    return cleaned;
  })
  .catch({});

export type ActivityChartLayouts = Partial<
  Record<ChartLayoutSport, SportChartLayout>
>;

/** Map any sport group onto one of the four saved chart layouts. */
export function chartSportForGroup(group: SportGroupId): ChartLayoutSport {
  return group === "run" || group === "ride" || group === "swim"
    ? group
    : "other";
}

/** Resolve the saved chart layout for a sport with defaults filled in. */
export function resolveSportChartLayout(
  layout: Pick<ActivityLayout, "charts">,
  sport: ChartLayoutSport,
): SportChartLayout {
  const saved = layout.charts[sport];
  const seen = new Set<ChartPanelId>();
  const order: ChartPanelId[] = [];
  for (const id of saved?.order ?? []) {
    if (CHART_PANEL_IDS.includes(id) && !seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }
  for (const id of CHART_PANEL_IDS) {
    if (!seen.has(id)) order.push(id);
  }
  const hidden = [
    ...new Set(
      (saved?.hidden ?? []).filter((id) => CHART_PANEL_IDS.includes(id)),
    ),
  ];
  return {
    order,
    hidden,
    height: saved?.height ?? "regular",
  };
}

/** Apply the sport chart layout: filter hidden panels, then order them. */
export function applyChartLayout<T extends { id: ChartPanelId }>(
  panels: readonly T[],
  chartLayout: Pick<SportChartLayout, "order" | "hidden">,
): T[] {
  const rank = new Map<ChartPanelId, number>();
  chartLayout.order.forEach((id, index) => {
    if (!rank.has(id)) rank.set(id, index);
  });
  const hidden = new Set(chartLayout.hidden);
  return panels
    .filter((panel) => !hidden.has(panel.id))
    .map((panel, index) => ({ panel, index }))
    .sort(
      (a, b) =>
        (rank.get(a.panel.id) ?? 999) - (rank.get(b.panel.id) ?? 999) ||
        a.index - b.index,
    )
    .map((entry) => entry.panel);
}

function writeSportChartLayout(
  layout: ActivityLayout,
  sport: ChartLayoutSport,
  next: SportChartLayout,
): ActivityLayout {
  return { ...layout, charts: { ...layout.charts, [sport]: next } };
}

/** Move a channel up (-1) or down (1) in one sport's chart order. */
export function moveChartPanelInLayout(
  layout: ActivityLayout,
  sport: ChartLayoutSport,
  panelId: ChartPanelId,
  direction: -1 | 1,
): ActivityLayout {
  const current = resolveSportChartLayout(layout, sport);
  const order = [...current.order];
  const index = order.indexOf(panelId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= order.length) return layout;
  [order[index], order[target]] = [order[target]!, order[index]!];
  return writeSportChartLayout(layout, sport, { ...current, order });
}

/** Show or hide a chart channel for one sport. */
export function toggleChartPanelHiddenInLayout(
  layout: ActivityLayout,
  sport: ChartLayoutSport,
  panelId: ChartPanelId,
): ActivityLayout {
  const current = resolveSportChartLayout(layout, sport);
  const hidden = current.hidden.includes(panelId)
    ? current.hidden.filter((id) => id !== panelId)
    : [...current.hidden, panelId];
  return writeSportChartLayout(layout, sport, { ...current, hidden });
}

/** Set the panel height preset for one sport. */
export function setChartLayoutHeightInLayout(
  layout: ActivityLayout,
  sport: ChartLayoutSport,
  height: ChartLayoutHeight,
): ActivityLayout {
  const current = resolveSportChartLayout(layout, sport);
  return writeSportChartLayout(layout, sport, { ...current, height });
}

/** Drop the saved chart layout for one sport, back to defaults. */
export function resetSportChartLayout(
  layout: ActivityLayout,
  sport: ChartLayoutSport,
): ActivityLayout {
  if (!(sport in layout.charts)) return layout;
  const charts = { ...layout.charts };
  delete charts[sport];
  return { ...layout, charts };
}

/** Pixel height for a chart panel at each size preset. */
export function chartPanelPixelHeight(
  height: ChartLayoutHeight,
  phone: boolean,
): number {
  if (height === "compact") return phone ? 88 : 104;
  if (height === "tall") return phone ? 180 : 216;
  return phone ? 112 : 132;
}

export const MAX_CUSTOM_PANELS = 8;
export const MAX_PANEL_FIELDS = 8;
export const MAX_PANEL_TITLE_LENGTH = 60;
export const MAX_PANEL_TEXT_LENGTH = 2000;

const panelIdSchema = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,40}$/, "Panel id is not valid.");

export const customPanelSchema = z
  .object({
    id: panelIdSchema,
    title: z
      .string()
      .trim()
      .min(1, "Add a title for the panel.")
      .max(MAX_PANEL_TITLE_LENGTH),
    tab: z.enum(ACTIVITY_PANEL_TABS),
    kind: z.enum(CUSTOM_PANEL_KINDS),
    text: z.string().max(MAX_PANEL_TEXT_LENGTH).default(""),
    fields: z
      .array(z.string())
      .max(MAX_PANEL_FIELDS)
      .default([])
      .transform((fields) => [
        ...new Set(fields.filter((field) => FIELD_IDS.has(field))),
      ]),
    stream: z.enum(CUSTOM_PANEL_STREAMS).nullable().default(null),
  })
  .strict();

export type CustomPanel = z.infer<typeof customPanelSchema>;

export const activityLayoutSchema = z
  .object({
    summaryStyle: z.enum(SUMMARY_LAYOUT_STYLES).default("row"),
    hiddenStats: z
      .array(z.string().min(1).max(60))
      .max(40)
      .default([])
      .transform((items) => [...new Set(items)]),
    statOrder: z
      .array(z.string().min(1).max(60))
      .max(40)
      .default([])
      .transform((items) => [...new Set(items)]),
    // Extra saved panels are cleaned and cut to MAX_CUSTOM_PANELS below, so
    // one stale panel never resets the rest of the layout.
    panels: z.array(customPanelSchema).max(40).default([]),
    // Per-sport chart layout. Bad chart data resets only the charts.
    charts: chartsSchema,
  })
  .strict();

export type ActivityLayout = z.infer<typeof activityLayoutSchema>;

export const DEFAULT_ACTIVITY_LAYOUT: ActivityLayout = {
  summaryStyle: "row",
  hiddenStats: [],
  statOrder: [],
  panels: [],
  charts: {},
};

/** A fresh copy of the default layout so edits never touch the constant. */
export function createDefaultActivityLayout(): ActivityLayout {
  return {
    summaryStyle: "row",
    hiddenStats: [],
    statOrder: [],
    panels: [],
    charts: {},
  };
}

function cleanPanels(panels: readonly CustomPanel[]): CustomPanel[] {
  const seen = new Set<string>();
  const result: CustomPanel[] = [];
  for (const panel of panels) {
    if (seen.has(panel.id)) continue;
    // A panel with no fields or no stream would render empty. Drop it.
    if (panel.kind === "stats" && panel.fields.length === 0) continue;
    if (panel.kind === "stream" && panel.stream === null) continue;
    seen.add(panel.id);
    result.push(panel);
    if (result.length >= MAX_CUSTOM_PANELS) break;
  }
  return result;
}

/** Parse saved layout. Bad data falls back to the defaults; never throws. */
export function parseActivityLayout(raw: string | null): ActivityLayout {
  if (!raw) return createDefaultActivityLayout();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return createDefaultActivityLayout();
  }
  const result = activityLayoutSchema.safeParse(parsed);
  if (!result.success) return createDefaultActivityLayout();
  return { ...result.data, panels: cleanPanels(result.data.panels) };
}

export function serializeActivityLayout(layout: ActivityLayout): string {
  return JSON.stringify(layout);
}

/**
 * Order labels by the saved order. Labels not in the saved order keep their
 * incoming order at the end. Unknown saved labels are ignored.
 */
export function orderStatLabels(
  labels: readonly string[],
  order: readonly string[],
): string[] {
  const rank = new Map<string, number>();
  order.forEach((label, index) => {
    if (labels.includes(label) && !rank.has(label)) rank.set(label, index);
  });
  return labels
    .map((label, index) => ({ label, index }))
    .sort((a, b) => {
      const rankA = rank.get(a.label);
      const rankB = rank.get(b.label);
      if (rankA === undefined && rankB === undefined) return a.index - b.index;
      if (rankA === undefined) return 1;
      if (rankB === undefined) return -1;
      return rankA - rankB;
    })
    .map((entry) => entry.label);
}

/** Apply the saved order and hidden fields to the activity header stats. */
export function applyStatLayout<T extends { label: string }>(
  stats: readonly T[],
  layout: Pick<ActivityLayout, "hiddenStats" | "statOrder">,
): T[] {
  const byLabel = new Map(stats.map((stat) => [stat.label, stat]));
  const labels = orderStatLabels(
    stats.map((stat) => stat.label),
    layout.statOrder,
  );
  const hidden = new Set(layout.hiddenStats);
  const result: T[] = [];
  for (const label of labels) {
    if (hidden.has(label)) continue;
    const stat = byLabel.get(label);
    if (stat) result.push(stat);
  }
  return result;
}

/** Move one field label up (-1) or down (1) in the saved order. */
export function moveStatInOrder(
  labels: readonly string[],
  order: readonly string[],
  label: string,
  direction: -1 | 1,
): string[] {
  const ordered = orderStatLabels(labels, order);
  const index = ordered.indexOf(label);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= ordered.length) return ordered;
  [ordered[index], ordered[target]] = [ordered[target]!, ordered[index]!];
  return ordered;
}

export function toggleStatHiddenInLayout(
  layout: ActivityLayout,
  label: string,
): ActivityLayout {
  const hidden = layout.hiddenStats.includes(label);
  return {
    ...layout,
    hiddenStats: hidden
      ? layout.hiddenStats.filter((item) => item !== label)
      : [...layout.hiddenStats, label],
  };
}

/** Add or replace a custom panel. Invalid or full lists return the layout. */
export function upsertPanelInLayout(
  layout: ActivityLayout,
  panel: CustomPanel,
  existing?: string,
): ActivityLayout {
  const parsed = customPanelSchema.safeParse(panel);
  if (!parsed.success) return layout;
  const next = layout.panels.filter(
    (item) => item.id !== panel.id && item.id !== existing,
  );
  if (!layout.panels.some((item) => item.id === panel.id) && !existing) {
    if (next.length >= MAX_CUSTOM_PANELS) return layout;
  }
  next.push(parsed.data);
  return { ...layout, panels: cleanPanels(next) };
}

export function removePanelFromLayout(
  layout: ActivityLayout,
  panelId: string,
): ActivityLayout {
  return {
    ...layout,
    panels: layout.panels.filter((panel) => panel.id !== panelId),
  };
}

/** A short unique panel id that is safe to store and use as a React key. */
export function createCustomPanelId(existing: readonly string[]): string {
  const taken = new Set(existing);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const id = `panel-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    if (!taken.has(id)) return id;
  }
  return `panel-${Date.now().toString(36)}`;
}

/** Wrapper classes for the activity summary stats for each layout style. */
export function summaryStatsClass(style: SummaryLayoutStyle): string {
  switch (style) {
    case "grid":
      return "grid min-w-0 flex-1 basis-64 grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3 lg:grid-cols-4";
    case "compact":
      return "flex min-w-0 flex-1 basis-64 flex-wrap items-baseline gap-x-5 gap-y-2";
    case "row":
    default:
      return "flex min-w-0 flex-1 basis-64 flex-wrap items-end gap-x-6 gap-y-4 sm:gap-x-10";
  }
}

/** Value text size for the activity summary stats for each layout style. */
export function summaryStatValueClass(style: SummaryLayoutStyle): string {
  switch (style) {
    case "grid":
      return "text-xl sm:text-2xl";
    case "compact":
      return "text-base sm:text-lg";
    case "row":
    default:
      return "text-2xl sm:text-3xl";
  }
}

/** Thin non-null series to at most maxPoints, keeping first and last. */
export function downsampleSeries(
  values: readonly (number | null)[],
  maxPoints: number,
): (number | null)[] {
  const limit = Math.max(2, Math.floor(maxPoints));
  if (values.length <= limit) return [...values];
  const result: (number | null)[] = [];
  for (let index = 0; index < limit; index += 1) {
    const source = Math.round((index / (limit - 1)) * (values.length - 1));
    result.push(values[source] ?? null);
  }
  return result;
}

/**
 * SVG path for a small line chart of stream values. Null samples break the
 * line. Returns null when fewer than two numeric samples exist.
 */
export function buildSparklinePath(
  values: readonly (number | null)[],
  width: number,
  height: number,
): string | null {
  if (!(width > 0) || !(height > 0)) return null;
  const numeric = values.filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );
  if (numeric.length < 2) return null;
  const min = Math.min(...numeric);
  const max = Math.max(...numeric);
  const span = max - min;
  const pad = 2;
  const usableHeight = Math.max(1, height - pad * 2);
  const step = values.length > 1 ? width / (values.length - 1) : width;
  const commands: string[] = [];
  let drawing = false;
  values.forEach((value, index) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      drawing = false;
      return;
    }
    const x = Math.round(index * step * 100) / 100;
    const ratio = span > 0 ? (value - min) / span : 0.5;
    const y = Math.round((pad + (1 - ratio) * usableHeight) * 100) / 100;
    commands.push(`${drawing ? "L" : "M"}${x} ${y}`);
    drawing = true;
  });
  if (!commands.some((command) => command.startsWith("L"))) return null;
  return commands.join(" ");
}
