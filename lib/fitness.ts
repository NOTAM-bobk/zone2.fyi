import {
  addDays,
  addMonthsToKey,
  dateKeyToUtcMs,
  diffDays,
  isValidDateKey,
  MIN_DATE_KEY,
  startOfMonthKey,
  startOfWeekKey,
  type DateKey,
} from "@/lib/date-keys";
import {
  formatDateRange,
  formatDayMonth,
  formatMonthShortYear,
  formatMonthYear,
} from "@/lib/calendar-format";
import {
  getActivityDateKey,
  getEventCoveredDays,
  getEventStartKey,
  isWorkoutEvent,
  type DateRange,
} from "@/lib/calendar";
import type {
  ActivitySummary,
  CalendarEventSummary,
  ActivityZoneBucket,
  ActivityZoneKind,
  ActivityZonePaceUnit,
  ActivityZoneSet,
  ActivityZoneSummary,
  WellnessDay,
} from "@/lib/intervals/types";
import {
  getSportGroup,
  SPORT_GROUP_IDS,
  type SportGroupId,
} from "@/lib/sports";
import {
  formatDistanceShort,
  formatDurationShort,
  formatElevation,
  type UnitSystem,
} from "@/lib/units";

export const FITNESS_RANGE_IDS = ["6w", "3m", "6m", "1y", "all"] as const;
export type FitnessRangeId = (typeof FITNESS_RANGE_IDS)[number];

export const FITNESS_RANGE_OPTIONS: readonly {
  value: FitnessRangeId;
  label: string;
}[] = [
  { value: "6w", label: "6 wk" },
  { value: "3m", label: "3 mo" },
  { value: "6m", label: "6 mo" },
  { value: "1y", label: "1 yr" },
  { value: "all", label: "All" },
];

/** Inclusive date range for a fitness or wellness preset. */
export function getFitnessRange(id: FitnessRangeId, today: DateKey): DateRange {
  let from: DateKey;
  if (id === "6w") from = addDays(today, -41);
  else if (id === "3m") from = addMonthsToKey(today, -3);
  else if (id === "6m") from = addMonthsToKey(today, -6);
  else if (id === "1y") from = addMonthsToKey(today, -12);
  else from = MIN_DATE_KEY;
  if (from > today) from = today;
  return { from, to: today };
}

/** Extra lookback days so 7-day rolling averages are complete at range start. */
export const WELLNESS_LOOKBACK_DAYS = 6;

export function getWellnessFetchRange(range: DateRange): DateRange {
  const buffered = addDays(range.from, -WELLNESS_LOOKBACK_DAYS);
  return {
    from: buffered < MIN_DATE_KEY ? MIN_DATE_KEY : buffered,
    to: range.to,
  };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function formatSigned(value: number, digits = 1): string {
  const rounded = Number(value.toFixed(digits));
  if (rounded === 0) return (0).toFixed(digits);
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(digits)}`;
}

export function formatOneDecimal(value: number | null): string {
  return value === null ? "—" : value.toFixed(1);
}

function downsampleEvenly<T>(points: readonly T[], maxPoints: number): T[] {
  if (points.length <= maxPoints) return [...points];
  const result: T[] = [];
  const last = points.length - 1;
  for (let index = 0; index < maxPoints; index += 1) {
    const sourceIndex = Math.round((index * last) / (maxPoints - 1));
    const point = points[sourceIndex];
    if (point !== undefined && result[result.length - 1] !== point) {
      result.push(point);
    }
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/* Performance management                                                     */
/* -------------------------------------------------------------------------- */

export type PmcPoint = {
  date: DateKey;
  timeMs: number;
  ctl: number | null;
  atl: number | null;
  form: number | null;
  /** Change in fitness (CTL) over the previous 7 days. */
  rampRate?: number | null;
};

const MAX_PMC_POINTS = 600;

/** Up to this many points, form is drawn as bars; longer ranges use a line. */
export const PMC_FORM_BAR_MAX_POINTS = 180;

/** Time constants for fitness (CTL) and fatigue (ATL). */
export const PMC_FITNESS_TIME_CONSTANT_DAYS = 42;
export const PMC_FATIGUE_TIME_CONSTANT_DAYS = 7;

/** Default projection window when no race is on the calendar. */
export const PMC_PROJECTION_DEFAULT_DAYS = 42;
/** Furthest race, in days from today, that the projection looks for. */
export const PMC_RACE_LOOKAHEAD_DAYS = 183;
/** Hard cap on projected days to keep the chart and the math bounded. */
export const PMC_MAX_PROJECTION_DAYS = 366;

export function shouldDrawPmcFormBars(pointCount: number): boolean {
  return pointCount <= PMC_FORM_BAR_MAX_POINTS;
}

/**
 * Fill ramp rate from the CTL history when a day has no stored value. Uses
 * the closest earlier reading at least 7 days back and scales it to a weekly
 * change.
 */
function fillDerivedRampRates(points: readonly PmcPoint[]): void {
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    if (!point) continue;
    if (point.rampRate !== undefined && point.rampRate !== null) continue;
    point.rampRate = null;
    if (point.ctl === null) continue;
    const target = addDays(point.date, -7);
    for (let earlierIndex = index - 1; earlierIndex >= 0; earlierIndex -= 1) {
      const earlier = points[earlierIndex];
      if (!earlier) continue;
      if (earlier.date > target) continue;
      if (earlier.ctl === null) continue;
      const days = diffDays(point.date, earlier.date);
      if (days > 0) {
        point.rampRate = round1(((point.ctl - earlier.ctl) * 7) / days);
      }
      break;
    }
  }
}

/**
 * Build the fitness (CTL), fatigue (ATL), and form (TSB) series for a range.
 * Form is fitness minus fatigue because intervals.icu does not return it
 * directly. Missing days stay missing so the chart shows real gaps.
 */
export function buildPmcSeries(
  records: readonly WellnessDay[],
  range: DateRange,
): PmcPoint[] {
  const byDate = new Map<DateKey, WellnessDay>();
  for (const record of records) {
    if (!isValidDateKey(record.date)) continue;
    if (record.date < range.from || record.date > range.to) continue;
    byDate.set(record.date, record);
  }

  const points: PmcPoint[] = [];
  for (const date of [...byDate.keys()].sort()) {
    const record = byDate.get(date);
    if (!record) continue;
    if (record.ctl === null && record.atl === null) continue;
    points.push({
      date,
      timeMs: dateKeyToUtcMs(date),
      ctl: record.ctl,
      atl: record.atl,
      form:
        record.ctl !== null && record.atl !== null
          ? round1(record.ctl - record.atl)
          : null,
      rampRate:
        record.rampRate !== null && Number.isFinite(record.rampRate)
          ? record.rampRate
          : null,
    });
  }

  fillDerivedRampRates(points);
  return downsampleEvenly(points, MAX_PMC_POINTS);
}

export type PmcSummary = {
  date: DateKey;
  ctl: number | null;
  atl: number | null;
  form: number | null;
  rampRate: number | null;
};

/**
 * Latest fitness values up to today. Ramp rate comes from intervals.icu when
 * present; otherwise it falls back to the change in CTL over the last week.
 */
export function getLatestPmc(
  records: readonly WellnessDay[],
  today: DateKey,
): PmcSummary | null {
  const sorted = records
    .filter(
      (record) =>
        isValidDateKey(record.date) &&
        record.date <= today &&
        (record.ctl !== null ||
          record.atl !== null ||
          record.rampRate !== null),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  const latest = sorted[sorted.length - 1];
  if (!latest) return null;

  const form =
    latest.ctl !== null && latest.atl !== null
      ? round1(latest.ctl - latest.atl)
      : null;

  let rampRate = latest.rampRate;
  if (rampRate === null && latest.ctl !== null) {
    const target = addDays(latest.date, -7);
    for (let index = sorted.length - 2; index >= 0; index -= 1) {
      const earlier = sorted[index];
      if (!earlier || earlier.date > target) continue;
      if (earlier.ctl === null) continue;
      const days = diffDays(latest.date, earlier.date);
      if (days > 0) {
        rampRate = round1(((latest.ctl - earlier.ctl) * 7) / days);
      }
      break;
    }
  }

  return {
    date: latest.date,
    ctl: latest.ctl,
    atl: latest.atl,
    form,
    rampRate,
  };
}

/**
 * True when any wellness day has fitness (CTL) or fatigue (ATL) values. When
 * this is false, the fitness page falls back to uploaded activity files.
 */
export function hasWellnessLoad(records: readonly WellnessDay[]): boolean {
  return records.some(
    (record) =>
      isValidDateKey(record.date) &&
      (record.ctl !== null || record.atl !== null),
  );
}

/**
 * True when the fitness page should read uploaded activity files for its
 * cards, PMC, and ramp rate: the account has uploads only, or the provider
 * has no CTL/ATL values to show. Provider requests that are still loading or
 * failed keep the current provider path.
 */
export function needsUploadedFitness(input: {
  filesOnly: boolean;
  providerHasLoad: boolean;
  providerPending: boolean;
  providerFailed: boolean;
}): boolean {
  return (
    input.filesOnly ||
    (!input.providerPending && !input.providerFailed && !input.providerHasLoad)
  );
}

export type FitnessSourceState = {
  usingUploaded: boolean;
  pending: boolean;
  errorSource: "provider" | "files" | null;
};

/**
 * Pick the source for the fitness cards, PMC, and ramp rate. Provider
 * wellness CTL/ATL stays first. Uploaded daily rows fill in only when
 * `wantsUploaded` is true and at least one day exists.
 */
export function resolveFitnessSource(input: {
  filesOnly: boolean;
  wantsUploaded: boolean;
  providerPending: boolean;
  providerFailed: boolean;
  uploadsPending: boolean;
  uploadsFailed: boolean;
  uploadCount: number;
}): FitnessSourceState {
  const usingUploaded = input.wantsUploaded && input.uploadCount > 0;
  const pending = input.filesOnly
    ? input.uploadsPending
    : input.providerPending || (input.wantsUploaded && input.uploadsPending);
  const errorSource = input.filesOnly
    ? input.uploadsFailed
      ? "files"
      : null
    : input.providerFailed
      ? "provider"
      : input.wantsUploaded && input.uploadsFailed
        ? "files"
        : null;
  return { usingUploaded, pending, errorSource };
}

export type FormTone = "fresh" | "neutral" | "working" | "overloaded";

export function describeForm(
  form: number | null,
): { label: string; tone: FormTone } | null {
  if (form === null) return null;
  if (form > 5) return { label: "Fresh", tone: "fresh" };
  if (form >= -10) return { label: "Neutral", tone: "neutral" };
  if (form >= -30) return { label: "Working", tone: "working" };
  return { label: "Overloaded", tone: "overloaded" };
}

export type RampTone = "building" | "steady" | "easing" | "fast";

export function describeRampRate(
  rampRate: number | null,
): { label: string; tone: RampTone } | null {
  if (rampRate === null) return null;
  if (rampRate > 8) return { label: "Rising fast", tone: "fast" };
  if (rampRate > 1) return { label: "Building", tone: "building" };
  if (rampRate >= -2) return { label: "Steady", tone: "steady" };
  return { label: "Easing", tone: "easing" };
}

/* -------------------------------------------------------------------------- */
/* Future projection                                                          */
/* -------------------------------------------------------------------------- */

export type PmcAnchor = {
  date: DateKey;
  ctl: number;
  atl: number;
};

/**
 * Latest day on or before today with both fitness (CTL) and fatigue (ATL).
 * The future projection starts from this day.
 */
export function getPmcAnchor(
  records: readonly WellnessDay[],
  today: DateKey,
): PmcAnchor | null {
  let latest: PmcAnchor | null = null;
  for (const record of records) {
    if (!isValidDateKey(record.date) || record.date > today) continue;
    if (record.ctl === null || record.atl === null) continue;
    if (!latest || record.date > latest.date) {
      latest = { date: record.date, ctl: record.ctl, atl: record.atl };
    }
  }
  return latest;
}

export type PlannedLoadDay = {
  date: DateKey;
  /** Total planned load for workouts starting on this date. */
  load: number;
  /** Number of events that add load on this date. */
  count: number;
};

export type PlannedLoadWindow = {
  days: Map<DateKey, PlannedLoadDay>;
  /** Workout and race events starting in the window with a load target. */
  sessionsWithLoad: number;
  /** Workout and race events starting in the window without a load target. */
  sessionsWithoutLoad: number;
  /** Sum of planned load for events starting in the window. */
  totalLoad: number;
};

/**
 * Collect planned training load by day for events that start inside the
 * window. A multi-day event adds its load once, on its start day. Events
 * without a load target are counted so the projection can say what it leaves
 * out. Notes and other non-training events are skipped.
 */
export function collectPlannedLoads(
  events: readonly CalendarEventSummary[],
  from: DateKey,
  to: DateKey,
): PlannedLoadWindow {
  const days = new Map<DateKey, PlannedLoadDay>();
  let sessionsWithLoad = 0;
  let sessionsWithoutLoad = 0;
  let totalLoad = 0;
  if (from > to) {
    return { days, sessionsWithLoad, sessionsWithoutLoad, totalLoad };
  }

  for (const event of events) {
    if (!isWorkoutEvent(event)) continue;
    const day = getEventStartKey(event);
    if (!day || day < from || day > to) continue;
    const load = event.plannedLoad;
    if (load === null || !Number.isFinite(load) || load <= 0) {
      sessionsWithoutLoad += 1;
      continue;
    }
    const existing = days.get(day);
    if (existing) {
      existing.load += load;
      existing.count += 1;
    } else {
      days.set(day, { date: day, load, count: 1 });
    }
    sessionsWithLoad += 1;
    totalLoad += load;
  }

  for (const day of days.values()) day.load = round1(day.load);
  return {
    days,
    sessionsWithLoad,
    sessionsWithoutLoad,
    totalLoad: round1(totalLoad),
  };
}

export type PmcRaceCategory = "RACE_A" | "RACE_B" | "RACE_C";

export type PmcUpcomingRace = {
  id: string;
  name: string;
  date: DateKey;
  category: PmcRaceCategory;
  /** Days from today to the race start. */
  daysAway: number;
};

const RACE_CATEGORY_PRIORITY: Record<PmcRaceCategory, number> = {
  RACE_A: 0,
  RACE_B: 1,
  RACE_C: 2,
};

/**
 * Races from today through the lookahead window, soonest first. On the same
 * day, Race A comes before Race B before Race C.
 */
export function getProjectionRaces(
  events: readonly CalendarEventSummary[],
  today: DateKey,
  lookaheadDays = PMC_RACE_LOOKAHEAD_DAYS,
): PmcUpcomingRace[] {
  const races: PmcUpcomingRace[] = [];
  for (const event of events) {
    if (
      event.category !== "RACE_A" &&
      event.category !== "RACE_B" &&
      event.category !== "RACE_C"
    ) {
      continue;
    }
    const date = getEventStartKey(event);
    if (!date || date < today) continue;
    const daysAway = diffDays(date, today);
    if (daysAway > lookaheadDays) continue;
    races.push({
      id: event.id,
      name: event.name,
      date,
      category: event.category,
      daysAway,
    });
  }
  races.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      RACE_CATEGORY_PRIORITY[a.category] -
        RACE_CATEGORY_PRIORITY[b.category] ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id),
  );
  return races;
}

export type PmcProjectionPoint = {
  date: DateKey;
  timeMs: number;
  ctl: number;
  atl: number;
  form: number;
  rampRate: number | null;
  /** Planned load applied on this day. */
  plannedLoad: number;
  projected: true;
};

export type PmcProjection = {
  anchorDate: DateKey;
  horizonEnd: DateKey;
  /** One point per day after the anchor through the horizon end. */
  points: PmcProjectionPoint[];
  sessionsWithLoad: number;
  sessionsWithoutLoad: number;
  totalPlannedLoad: number;
  /** False when load on the horizon end itself was left out (race day). */
  includesHorizonLoad: boolean;
};

function latestCtlOnOrBefore(
  entries: readonly { date: DateKey; ctl: number }[],
  target: DateKey,
): { date: DateKey; ctl: number } | null {
  let low = 0;
  let high = entries.length - 1;
  let found: { date: DateKey; ctl: number } | null = null;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const entry = entries[middle];
    if (!entry) break;
    if (entry.date <= target) {
      found = entry;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/**
 * Project fitness (CTL), fatigue (ATL), form (TSB), and ramp rate forward from
 * the latest reading using the planned load on calendar events. Each day uses
 * the same exponential moving averages as the historical chart: fitness has a
 * 42-day time constant and fatigue a 7-day time constant. Days without
 * planned load count as rest days. A day's values include that day's planned
 * load, unless it is the horizon end and `includeHorizonLoad` is false, which
 * gives race-morning values before the race itself.
 */
export function buildPmcProjection({
  anchor,
  wellness,
  events,
  horizonEnd,
  includeHorizonLoad = true,
}: {
  anchor: PmcAnchor | null;
  wellness: readonly WellnessDay[];
  events: readonly CalendarEventSummary[];
  horizonEnd: DateKey;
  includeHorizonLoad?: boolean;
}): PmcProjection | null {
  if (!anchor || !isValidDateKey(anchor.date) || !isValidDateKey(horizonEnd)) {
    return null;
  }
  if (horizonEnd < anchor.date) return null;

  const cappedEnd = addDays(anchor.date, PMC_MAX_PROJECTION_DAYS);
  const effectiveEnd = horizonEnd > cappedEnd ? cappedEnd : horizonEnd;
  const firstDay = addDays(anchor.date, 1);
  const loadEnd = includeHorizonLoad ? effectiveEnd : addDays(effectiveEnd, -1);
  const planned = collectPlannedLoads(events, firstDay, loadEnd);

  const rampHistory: { date: DateKey; ctl: number }[] = [];
  const historical = wellness
    .filter(
      (record) =>
        isValidDateKey(record.date) &&
        record.date <= anchor.date &&
        record.ctl !== null,
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const record of historical) {
    if (record.ctl === null) continue;
    const previous = rampHistory[rampHistory.length - 1];
    if (previous && previous.date === record.date) {
      previous.ctl = record.ctl;
    } else {
      rampHistory.push({ date: record.date, ctl: record.ctl });
    }
  }
  const lastRampEntry = rampHistory[rampHistory.length - 1];
  if (!lastRampEntry || lastRampEntry.date !== anchor.date) {
    rampHistory.push({ date: anchor.date, ctl: anchor.ctl });
  }

  const fitnessStep = 1 - Math.exp(-1 / PMC_FITNESS_TIME_CONSTANT_DAYS);
  const fatigueStep = 1 - Math.exp(-1 / PMC_FATIGUE_TIME_CONSTANT_DAYS);
  let ctl = anchor.ctl;
  let atl = anchor.atl;
  const points: PmcProjectionPoint[] = [];
  let day = firstDay;
  for (
    let guard = 0;
    day <= effectiveEnd && guard < PMC_MAX_PROJECTION_DAYS;
    guard += 1
  ) {
    const plannedLoad = planned.days.get(day)?.load ?? 0;
    ctl += (plannedLoad - ctl) * fitnessStep;
    atl += (plannedLoad - atl) * fatigueStep;

    let rampRate: number | null = null;
    const earlier = latestCtlOnOrBefore(rampHistory, addDays(day, -7));
    if (earlier) {
      const days = diffDays(day, earlier.date);
      if (days > 0) rampRate = round1(((ctl - earlier.ctl) * 7) / days);
    }
    rampHistory.push({ date: day, ctl });

    points.push({
      date: day,
      timeMs: dateKeyToUtcMs(day),
      ctl: round1(ctl),
      atl: round1(atl),
      form: round1(ctl - atl),
      rampRate,
      plannedLoad: round1(plannedLoad),
      projected: true,
    });
    day = addDays(day, 1);
  }

  return {
    anchorDate: anchor.date,
    horizonEnd: effectiveEnd,
    points,
    sessionsWithLoad: planned.sessionsWithLoad,
    sessionsWithoutLoad: planned.sessionsWithoutLoad,
    totalPlannedLoad: planned.totalLoad,
    includesHorizonLoad: includeHorizonLoad,
  };
}

export type PmcChartRow = {
  date: DateKey;
  timeMs: number;
  /** Historical values. Projected days leave these null so solid lines stop. */
  ctl: number | null;
  atl: number | null;
  form: number | null;
  rampRate: number | null;
  plannedLoad: number | null;
  projected: boolean;
  /** Values for the dashed projection lines. The anchor row bridges history. */
  projectedCtl: number | null;
  projectedAtl: number | null;
  projectedForm: number | null;
  projectedRampRate: number | null;
};

/** Join historical PMC points and an optional projection into chart rows. */
export function buildPmcChartRows(
  points: readonly PmcPoint[],
  projection: PmcProjection | null,
): PmcChartRow[] {
  const rows: PmcChartRow[] = points.map((point) => ({
    date: point.date,
    timeMs: point.timeMs,
    ctl: point.ctl,
    atl: point.atl,
    form: point.form,
    rampRate: point.rampRate ?? null,
    plannedLoad: null,
    projected: false,
    projectedCtl: null,
    projectedAtl: null,
    projectedForm: null,
    projectedRampRate: null,
  }));
  if (!projection || projection.points.length === 0) return rows;

  const lastIndex = rows.length - 1;
  const lastRow = lastIndex >= 0 ? rows[lastIndex] : undefined;
  const anchorRow =
    lastRow && lastRow.date === projection.anchorDate ? lastRow : null;
  if (anchorRow && anchorRow.ctl !== null && anchorRow.atl !== null) {
    anchorRow.projectedCtl = anchorRow.ctl;
    anchorRow.projectedAtl = anchorRow.atl;
    anchorRow.projectedForm = anchorRow.form;
    anchorRow.projectedRampRate = anchorRow.rampRate;
  }
  const lastDate = lastRow?.date ?? "";
  for (const point of projection.points) {
    if (point.date <= lastDate) continue;
    rows.push({
      date: point.date,
      timeMs: point.timeMs,
      ctl: null,
      atl: null,
      form: null,
      rampRate: null,
      plannedLoad: point.plannedLoad,
      projected: true,
      projectedCtl: point.ctl,
      projectedAtl: point.atl,
      projectedForm: point.form,
      projectedRampRate: point.rampRate,
    });
  }
  return rows;
}

/* -------------------------------------------------------------------------- */
/* Training volume                                                            */
/* -------------------------------------------------------------------------- */

export const VOLUME_METRICS = [
  "time",
  "distance",
  "load",
  "elevation",
] as const;
export type VolumeMetric = (typeof VOLUME_METRICS)[number];

export const VOLUME_GRANULARITIES = ["week", "month"] as const;
export type VolumeGranularity = (typeof VOLUME_GRANULARITIES)[number];

export const VOLUME_METRIC_OPTIONS: readonly {
  value: VolumeMetric;
  label: string;
}[] = [
  { value: "time", label: "Time" },
  { value: "distance", label: "Distance" },
  { value: "load", label: "Load" },
  { value: "elevation", label: "Elevation" },
];

export const VOLUME_GRANULARITY_OPTIONS: readonly {
  value: VolumeGranularity;
  label: string;
}[] = [
  { value: "week", label: "Weekly" },
  { value: "month", label: "Monthly" },
];

export type VolumeBucket = {
  key: DateKey;
  label: string;
  fullLabel: string;
  values: Record<SportGroupId, number>;
  total: number;
};

export type VolumeSeries = {
  buckets: VolumeBucket[];
  groups: SportGroupId[];
  total: number;
  maxValue: number;
  granularity: VolumeGranularity;
  /** True when a long weekly range was switched to monthly bars. */
  autoMonthly: boolean;
};

const MAX_WEEKLY_BUCKETS = 156;
const MAX_VOLUME_BUCKETS = 600;

function emptySportValues(): Record<SportGroupId, number> {
  return { run: 0, ride: 0, swim: 0, strength: 0, walk: 0, other: 0 };
}

function getVolumeValue(
  activity: ActivitySummary,
  metric: VolumeMetric,
): number {
  if (activity.limited) return 0;
  if (metric === "time") return activity.movingTimeSeconds ?? 0;
  if (metric === "distance") return activity.distanceMeters ?? 0;
  if (metric === "elevation") return activity.elevationGainMeters ?? 0;
  return activity.trainingLoad ?? 0;
}

/**
 * Bucket completed activities by week or month and stack them by sport group.
 * Limited Strava entries contribute nothing. For the all-time range, buckets
 * start at the earliest activity with data instead of year 2000.
 */
export function buildVolumeSeries(
  activities: readonly ActivitySummary[],
  range: DateRange,
  requestedGranularity: VolumeGranularity,
  weekStartsOn: 0 | 1,
  metric: VolumeMetric,
): VolumeSeries {
  const inRange: { activity: ActivitySummary; date: DateKey; value: number }[] =
    [];
  for (const activity of activities) {
    if (activity.limited) continue;
    const date = getActivityDateKey(activity);
    if (!date || date < range.from || date > range.to) continue;
    const value = getVolumeValue(activity, metric);
    if (value <= 0) continue;
    inRange.push({ activity, date, value });
  }

  const isAllRange = range.from <= MIN_DATE_KEY;
  let startDate = range.from;
  if (isAllRange) {
    let earliest: DateKey | null = null;
    for (const item of inRange) {
      if (earliest === null || item.date < earliest) earliest = item.date;
    }
    if (earliest === null) {
      return {
        buckets: [],
        groups: [],
        total: 0,
        maxValue: 0,
        granularity: requestedGranularity,
        autoMonthly: false,
      };
    }
    startDate = earliest;
  }

  let granularity = requestedGranularity;
  let autoMonthly = false;
  if (granularity === "week") {
    const firstWeek = startOfWeekKey(startDate, weekStartsOn);
    const lastWeek = startOfWeekKey(range.to, weekStartsOn);
    const weekCount = Math.floor(diffDays(lastWeek, firstWeek) / 7) + 1;
    if (weekCount > MAX_WEEKLY_BUCKETS) {
      granularity = "month";
      autoMonthly = true;
    }
  }

  const bucketKeys: DateKey[] = [];
  if (granularity === "week") {
    let cursor = startOfWeekKey(startDate, weekStartsOn);
    const last = startOfWeekKey(range.to, weekStartsOn);
    while (cursor <= last && bucketKeys.length < MAX_VOLUME_BUCKETS) {
      bucketKeys.push(cursor);
      cursor = addDays(cursor, 7);
    }
  } else {
    let cursor = startOfMonthKey(startDate);
    const last = startOfMonthKey(range.to);
    while (cursor <= last && bucketKeys.length < MAX_VOLUME_BUCKETS) {
      bucketKeys.push(cursor);
      cursor = addMonthsToKey(cursor, 1);
    }
  }

  const bucketMap = new Map<DateKey, VolumeBucket>();
  for (const key of bucketKeys) {
    bucketMap.set(key, {
      key,
      label:
        granularity === "week"
          ? formatDayMonth(key)
          : formatMonthShortYear(key),
      fullLabel:
        granularity === "week"
          ? `Week of ${formatDateRange(key, addDays(key, 6))}`
          : formatMonthYear(key),
      values: emptySportValues(),
      total: 0,
    });
  }

  for (const item of inRange) {
    const key =
      granularity === "week"
        ? startOfWeekKey(item.date, weekStartsOn)
        : startOfMonthKey(item.date);
    const bucket = bucketMap.get(key);
    if (!bucket) continue;
    const group = getSportGroup(item.activity.type);
    bucket.values[group] += item.value;
    bucket.total += item.value;
  }

  const buckets = bucketKeys
    .map((key) => bucketMap.get(key))
    .filter((bucket): bucket is VolumeBucket => bucket !== undefined);
  const groups = SPORT_GROUP_IDS.filter((group) =>
    buckets.some((bucket) => bucket.values[group] > 0),
  );
  let total = 0;
  let maxValue = 0;
  for (const bucket of buckets) {
    total += bucket.total;
    if (bucket.total > maxValue) maxValue = bucket.total;
  }

  return { buckets, groups, total, maxValue, granularity, autoMonthly };
}

export type VolumeChartRow = {
  key: DateKey;
  label: string;
  fullLabel: string;
  total: number;
} & Record<SportGroupId, number>;

export function toVolumeChartRows(
  buckets: readonly VolumeBucket[],
): VolumeChartRow[] {
  return buckets.map((bucket) => ({
    key: bucket.key,
    label: bucket.label,
    fullLabel: bucket.fullLabel,
    total: bucket.total,
    ...bucket.values,
  }));
}

const integerFormat = new Intl.NumberFormat("en-US");

export function formatVolumeValue(
  metric: VolumeMetric,
  value: number,
  unitSystem: UnitSystem,
): string {
  if (metric === "time") return formatDurationShort(value);
  if (metric === "distance") return formatDistanceShort(value, unitSystem);
  if (metric === "elevation") return formatElevation(value, unitSystem);
  return integerFormat.format(Math.round(value));
}

export function formatVolumeAxisTick(
  metric: VolumeMetric,
  value: number,
  unitSystem: UnitSystem,
): string {
  if (metric === "time") {
    const hours = value / 3_600;
    if (hours <= 0) return "0";
    if (hours >= 10) return `${Math.round(hours)}h`;
    if (hours >= 1) {
      return `${hours.toFixed(hours % 1 === 0 ? 0 : 1)}h`;
    }
    return `${hours.toFixed(1)}h`;
  }
  if (metric === "distance") {
    const converted =
      unitSystem === "imperial" ? value / 1_609.344 : value / 1_000;
    if (converted <= 0) return "0";
    if (converted >= 10) return String(Math.round(converted));
    return converted.toFixed(1).replace(/\.0$/, "");
  }
  if (metric === "elevation") {
    const converted =
      unitSystem === "imperial" ? value * 3.280_839_895 : value;
    if (converted <= 0) return "0";
    if (converted >= 10_000) return `${Math.round(converted / 1_000)}k`;
    if (converted >= 1_000) {
      return `${(converted / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
    }
    return String(Math.round(converted));
  }
  return integerFormat.format(Math.round(value));
}

/* -------------------------------------------------------------------------- */
/* Weekly load target                                                         */
/* -------------------------------------------------------------------------- */

export type WeeklyLoadTarget = {
  weekStart: DateKey;
  weekEnd: DateKey;
  /** Sum of planned load from calendar workouts and races in the week. */
  plannedLoad: number;
  plannedCount: number;
};

/**
 * Sum planned load from calendar workouts and races by week. A multi-day
 * event counts once in every week it covers. Events without a load target
 * are skipped.
 */
export function buildWeeklyLoadTargets(
  events: readonly CalendarEventSummary[],
  weekStartsOn: 0 | 1,
  range?: DateRange,
): Map<DateKey, WeeklyLoadTarget> {
  const targets = new Map<DateKey, WeeklyLoadTarget>();
  for (const event of events) {
    if (!isWorkoutEvent(event)) continue;
    const plannedLoad = event.plannedLoad;
    if (plannedLoad === null || !(plannedLoad > 0)) continue;

    const weeks = new Set<DateKey>();
    for (const day of getEventCoveredDays(event)) {
      weeks.add(startOfWeekKey(day, weekStartsOn));
    }
    for (const weekStart of weeks) {
      const weekEnd = addDays(weekStart, 6);
      if (range && (weekEnd < range.from || weekStart > range.to)) continue;
      const existing = targets.get(weekStart);
      if (existing) {
        existing.plannedLoad += plannedLoad;
        existing.plannedCount += 1;
      } else {
        targets.set(weekStart, {
          weekStart,
          weekEnd,
          plannedLoad,
          plannedCount: 1,
        });
      }
    }
  }
  for (const target of targets.values()) {
    target.plannedLoad = round1(target.plannedLoad);
  }
  return targets;
}

export type WeeklyLoadTone = "none" | "met" | "on-track" | "behind";

export type WeeklyLoadProgress = {
  weekStart: DateKey;
  weekEnd: DateKey;
  /** Null when no event in the week has a load target. */
  plannedLoad: number | null;
  plannedCount: number;
  /** Planned load for the part of the week that is already due. */
  dueLoad: number | null;
  actualLoad: number;
  percent: number | null;
  tone: WeeklyLoadTone;
};

/**
 * Compare completed training load with the planned load for one week. The
 * week is on track when actual load matches the plans that are already due,
 * and met once it reaches the full week target.
 */
export function buildWeeklyLoadProgress(
  events: readonly CalendarEventSummary[],
  activities: readonly ActivitySummary[],
  weekStart: DateKey,
  todayKey: DateKey,
  weekStartsOn: 0 | 1,
): WeeklyLoadProgress {
  const weekEnd = addDays(weekStart, 6);
  let plannedLoad = 0;
  let plannedCount = 0;
  let dueLoad = 0;
  for (const event of events) {
    if (!isWorkoutEvent(event)) continue;
    const load = event.plannedLoad;
    if (load === null || !(load > 0)) continue;
    const days = getEventCoveredDays(event).filter(
      (day) => startOfWeekKey(day, weekStartsOn) === weekStart,
    );
    if (days.length === 0) continue;
    plannedLoad += load;
    plannedCount += 1;
    // Events today are not overdue yet; they become due the next day.
    if (todayKey > weekEnd || days.some((day) => day < todayKey)) {
      dueLoad += load;
    }
  }

  let actualLoad = 0;
  for (const activity of activities) {
    if (activity.limited) continue;
    const day = getActivityDateKey(activity);
    if (!day || day < weekStart || day > weekEnd) continue;
    actualLoad += activity.trainingLoad ?? 0;
  }
  actualLoad = round1(actualLoad);

  const hasTarget = plannedCount > 0 && plannedLoad > 0;
  const target = hasTarget ? round1(plannedLoad) : null;
  const due = hasTarget ? round1(dueLoad) : null;
  const percent =
    target !== null ? Math.round((actualLoad / target) * 100) : null;

  let tone: WeeklyLoadTone = "none";
  if (target !== null) {
    if (actualLoad >= target) tone = "met";
    else if (due === null || due <= 0 || actualLoad >= due * 0.8) {
      tone = "on-track";
    } else tone = "behind";
  }

  return {
    weekStart,
    weekEnd,
    plannedLoad: target,
    plannedCount,
    dueLoad: due,
    actualLoad,
    percent,
    tone,
  };
}

/* -------------------------------------------------------------------------- */
/* Workload ratio                                                             */
/* -------------------------------------------------------------------------- */

export type WorkloadRatioPoint = {
  date: DateKey;
  timeMs: number;
  /** 7-day load divided by the 4-week weekly average load. */
  ratio: number | null;
  /** Training load from the 7 days ending on this date. */
  acuteLoad: number;
  /** 28-day training load divided by 4. */
  chronicWeeklyLoad: number | null;
};

/** Common acute:chronic workload target range. */
export const WORKLOAD_RATIO_TARGET = { min: 0.8, max: 1.3 } as const;

export function describeWorkloadRatio(
  ratio: number | null,
): { label: string; tone: "good" | "watch" | "neutral" } | null {
  if (ratio === null || !Number.isFinite(ratio)) return null;
  if (ratio > WORKLOAD_RATIO_TARGET.max) {
    return { label: "Above target", tone: "watch" };
  }
  if (ratio < WORKLOAD_RATIO_TARGET.min) {
    return { label: "Below target", tone: "neutral" };
  }
  return { label: "In target range", tone: "good" };
}

/**
 * Compare each day's 7-day training load with the 28-day weekly average.
 * Activities limited by Strava and sessions without load are skipped. The
 * caller should include about four weeks before the range start so the first
 * point already has a full 28-day window.
 */
export function buildWorkloadRatioSeries(
  activities: readonly ActivitySummary[],
  range: DateRange,
): WorkloadRatioPoint[] {
  const loadByDate = new Map<DateKey, number>();
  let earliest: DateKey | null = null;
  for (const activity of activities) {
    if (activity.limited) continue;
    const date = getActivityDateKey(activity);
    if (!date || date > range.to) continue;
    const load = activity.trainingLoad ?? 0;
    if (load <= 0) continue;
    loadByDate.set(date, (loadByDate.get(date) ?? 0) + load);
    if (earliest === null || date < earliest) earliest = date;
  }
  if (earliest === null) return [];

  const displayStart = range.from <= MIN_DATE_KEY ? earliest : range.from;
  if (displayStart > range.to) return [];

  // Daily loads from 27 days before the first visible day, with prefix sums
  // so each 7-day and 28-day window is exact.
  const dates: DateKey[] = [];
  const prefix: number[] = [0];
  for (
    let cursor = addDays(displayStart, -27);
    cursor <= range.to;
    cursor = addDays(cursor, 1)
  ) {
    dates.push(cursor);
    prefix.push((prefix[prefix.length - 1] ?? 0) + (loadByDate.get(cursor) ?? 0));
  }
  const windowSum = (endIndex: number, days: number): number =>
    (prefix[endIndex + 1] ?? 0) -
    (prefix[Math.max(0, endIndex + 1 - days)] ?? 0);

  const points: WorkloadRatioPoint[] = [];
  for (let index = 0; index < dates.length; index += 1) {
    const date = dates[index]!;
    if (date < displayStart) continue;
    const acute = windowSum(index, 7);
    const chronic = windowSum(index, 28);
    const chronicWeekly = chronic > 0 ? round1(chronic / 4) : null;
    points.push({
      date,
      timeMs: dateKeyToUtcMs(date),
      ratio:
        chronicWeekly !== null && chronicWeekly > 0
          ? Math.round((acute / chronicWeekly) * 100) / 100
          : null,
      acuteLoad: round1(Math.max(0, acute)),
      chronicWeeklyLoad: chronicWeekly,
    });
  }

  return downsampleEvenly(points, MAX_PMC_POINTS);
}

/* -------------------------------------------------------------------------- */
/* Zone distribution                                                          */
/* -------------------------------------------------------------------------- */

const ZONE_KIND_ORDER: readonly ActivityZoneKind[] = [
  "heartRate",
  "power",
  "pace",
];

type ZoneAccumulator = {
  totals: Map<number, number>;
  bounds: Map<number, { lower: number | null; upper: number | null }>;
  latestBasis?: "pace" | "gap";
  hasAny: boolean;
};

function createZoneAccumulator(): ZoneAccumulator {
  return {
    totals: new Map(),
    bounds: new Map(),
    hasAny: false,
  };
}

function addZoneSet(accumulator: ZoneAccumulator, set: ActivityZoneSet): void {
  accumulator.hasAny = true;
  if (set.kind === "pace" && set.basis) accumulator.latestBasis = set.basis;
  for (const bucket of set.buckets) {
    if (bucket.seconds > 0) {
      accumulator.totals.set(
        bucket.zone,
        (accumulator.totals.get(bucket.zone) ?? 0) + bucket.seconds,
      );
    }
    if (bucket.lower !== null || bucket.upper !== null) {
      accumulator.bounds.set(bucket.zone, {
        lower: bucket.lower,
        upper: bucket.upper,
      });
    }
  }
}

function toZoneSet(
  kind: ActivityZoneKind,
  accumulator: ZoneAccumulator,
  paceUnit?: ActivityZonePaceUnit,
): ActivityZoneSet | null {
  if (!accumulator.hasAny || accumulator.totals.size === 0) return null;
  const zoneNumbers = [...accumulator.totals.keys()].sort((a, b) => a - b);
  const maxZone = zoneNumbers[zoneNumbers.length - 1] ?? 0;
  if (maxZone <= 0) return null;

  const buckets: ActivityZoneBucket[] = [];
  for (let zone = 1; zone <= maxZone; zone += 1) {
    const rangeBounds = accumulator.bounds.get(zone);
    buckets.push({
      zone,
      seconds: accumulator.totals.get(zone) ?? 0,
      lower: rangeBounds?.lower ?? null,
      upper: rangeBounds?.upper ?? null,
    });
  }
  const totalSeconds = buckets.reduce(
    (sum, bucket) => sum + bucket.seconds,
    0,
  );
  if (totalSeconds <= 0) return null;

  return {
    kind,
    totalSeconds,
    buckets,
    ...(kind === "pace" && accumulator.latestBasis
      ? { basis: accumulator.latestBasis }
      : {}),
    ...(kind === "pace" && paceUnit ? { paceUnit } : {}),
  };
}

/**
 * Sum zone time across activities in a range. Zones are matched by zone
 * number; range labels and the pace basis come from the most recent activity
 * that has bounds for that zone. Swim pace zones stay separate from other
 * pace zones so each is formatted in its own units.
 */
export type IntensityBandId = "easy" | "moderate" | "hard";

export type IntensityBand = {
  id: IntensityBandId;
  label: string;
  zoneLabel: string;
  seconds: number;
  percent: number;
  color: string;
};

export type IntensityStatus = "easy" | "balanced" | "hard";

export type IntensityDistribution = {
  source: "heartRate" | "power";
  sourceLabel: string;
  totalSeconds: number;
  bands: IntensityBand[];
  easyPercent: number;
  moderatePercent: number;
  hardPercent: number;
  status: IntensityStatus;
  statusLabel: string;
};

/** Share of training time in easy zones that the 80/20 guideline points to. */
export const INTENSITY_EASY_GUIDE_PERCENT = 80;

function intensityBandForZone(zone: number): IntensityBandId {
  if (zone <= 2) return "easy";
  if (zone === 3) return "moderate";
  return "hard";
}

/**
 * Share of heart-rate (or power) zone time in easy, moderate, and hard bands.
 * Heart-rate zones win when both exist. Zones 1–2 are easy, zone 3 is
 * moderate, and zone 4 and up are hard.
 */
export function buildIntensityDistribution(
  zoneSets: readonly ActivityZoneSet[],
): IntensityDistribution | null {
  const usable = (set: ActivityZoneSet) =>
    set.totalSeconds > 0 && set.buckets.some((bucket) => bucket.seconds > 0);
  const sourceSet =
    zoneSets.find((set) => set.kind === "heartRate" && usable(set)) ??
    zoneSets.find((set) => set.kind === "power" && usable(set)) ??
    null;
  if (!sourceSet) return null;

  let easy = 0;
  let moderate = 0;
  let hard = 0;
  for (const bucket of sourceSet.buckets) {
    if (!(bucket.seconds > 0)) continue;
    const band = intensityBandForZone(bucket.zone);
    if (band === "easy") easy += bucket.seconds;
    else if (band === "moderate") moderate += bucket.seconds;
    else hard += bucket.seconds;
  }
  const totalSeconds = easy + moderate + hard;
  if (!(totalSeconds > 0)) return null;

  const percent = (seconds: number) => (seconds / totalSeconds) * 100;
  const easyPercent = percent(easy);
  const hardPercent = percent(hard);
  const status: IntensityStatus =
    easyPercent >= 75 ? "easy" : easyPercent >= 55 ? "balanced" : "hard";
  const statusLabel =
    status === "easy"
      ? "Easy-dominant"
      : status === "balanced"
        ? "Balanced"
        : "Hard-dominant";

  const bands: IntensityBand[] = [
    {
      id: "easy",
      label: "Easy",
      zoneLabel: "Zones 1–2",
      seconds: easy,
      percent: easyPercent,
      color: "var(--zone-2)",
    },
    {
      id: "moderate",
      label: "Moderate",
      zoneLabel: "Zone 3",
      seconds: moderate,
      percent: percent(moderate),
      color: "var(--zone-3)",
    },
    {
      id: "hard",
      label: "Hard",
      zoneLabel: "Zone 4 and up",
      seconds: hard,
      percent: hardPercent,
      color: "var(--zone-5)",
    },
  ];

  return {
    source: sourceSet.kind === "heartRate" ? "heartRate" : "power",
    sourceLabel:
      sourceSet.kind === "heartRate" ? "Heart-rate zones" : "Power zones",
    totalSeconds,
    bands,
    easyPercent,
    moderatePercent: percent(moderate),
    hardPercent,
    status,
    statusLabel,
  };
}

export type VolumeTrend = {
  /** Number of buckets in the rolling average: 4 weeks or 3 months. */
  rollingWindow: number;
  /** Trailing rolling average per bucket, null until the window is full. */
  rolling: (number | null)[];
  /** Mean total per bucket across the range. */
  average: number;
  /** Highest bucket in the range. */
  best: VolumeBucket | null;
  /** Mean of the most recent full rolling window. */
  recentAverage: number | null;
  /** Percent change of the recent window against the window before it. */
  changePct: number | null;
};

/** Rolling average and high-level trend for a volume series. */
export function buildVolumeTrend(series: VolumeSeries): VolumeTrend {
  const rollingWindow = series.granularity === "week" ? 4 : 3;
  const totals = series.buckets.map((bucket) => bucket.total);
  const rolling = totals.map((_, index) => {
    if (index < rollingWindow - 1) return null;
    let sum = 0;
    for (let offset = 0; offset < rollingWindow; offset += 1) {
      sum += totals[index - offset] ?? 0;
    }
    return sum / rollingWindow;
  });
  const average = totals.length > 0 ? series.total / totals.length : 0;
  let best: VolumeBucket | null = null;
  for (const bucket of series.buckets) {
    if (!best || bucket.total > best.total) best = bucket;
  }
  let recentAverage: number | null = null;
  let changePct: number | null = null;
  if (totals.length >= rollingWindow) {
    const recent = totals.slice(-rollingWindow);
    recentAverage =
      recent.reduce((sum, value) => sum + value, 0) / rollingWindow;
    if (totals.length >= rollingWindow * 2) {
      const previous = totals.slice(-rollingWindow * 2, -rollingWindow);
      const previousAverage =
        previous.reduce((sum, value) => sum + value, 0) / rollingWindow;
      if (previousAverage > 0) {
        changePct = ((recentAverage - previousAverage) / previousAverage) * 100;
      }
    }
  }
  return {
    rollingWindow,
    rolling,
    average,
    best,
    recentAverage,
    changePct,
  };
}

export function aggregateZoneSets(
  activities: readonly ActivityZoneSummary[],
  range: DateRange,
): ActivityZoneSet[] {
  const filtered = activities
    .filter(
      (activity) =>
        activity.date !== null &&
        activity.date >= range.from &&
        activity.date <= range.to,
    )
    .sort(
      (a, b) =>
        (a.date ?? "").localeCompare(b.date ?? "") ||
        a.id.localeCompare(b.id),
    );

  const results: ActivityZoneSet[] = [];

  for (const kind of ZONE_KIND_ORDER) {
    if (kind === "pace") {
      const distance = createZoneAccumulator();
      const swim = createZoneAccumulator();
      for (const activity of filtered) {
        const isSwim = getSportGroup(activity.type) === "swim";
        for (const set of activity.zoneSets) {
          if (set.kind !== "pace") continue;
          addZoneSet(isSwim ? swim : distance, set);
        }
      }
      const distanceSet = toZoneSet("pace", distance, "distance");
      if (distanceSet) results.push(distanceSet);
      const swimSet = toZoneSet("pace", swim, "swim");
      if (swimSet) results.push(swimSet);
      continue;
    }

    const accumulator = createZoneAccumulator();
    for (const activity of filtered) {
      for (const set of activity.zoneSets) {
        if (set.kind !== kind) continue;
        addZoneSet(accumulator, set);
      }
    }
    const zoneSet = toZoneSet(kind, accumulator);
    if (zoneSet) results.push(zoneSet);
  }

  return results;
}
