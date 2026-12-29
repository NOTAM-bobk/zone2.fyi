import type { DateRange } from "@/lib/calendar";
import {
  addDays,
  dateKeyToUtcMs,
  eachDayKey,
  isValidDateKey,
  MIN_DATE_KEY,
  type DateKey,
} from "@/lib/date-keys";
import type { WellnessDay } from "@/lib/intervals/types";
import {
  formatDurationShort,
  POUNDS_PER_KG,
  type UnitSystem,
} from "@/lib/units";

export const WELLNESS_METRIC_IDS = [
  "hrv",
  "restingHeartRate",
  "sleep",
  "sleepScore",
  "readiness",
  "steps",
  "weight",
  "bodyFat",
] as const;
export type WellnessMetricId = (typeof WELLNESS_METRIC_IDS)[number];

export type WellnessMetricDefinition = {
  id: WellnessMetricId;
  label: string;
  description: string;
  /** CSS colour variable used for the rolling average line. */
  color: string;
  getValue: (day: WellnessDay, unitSystem: UnitSystem) => number | null;
  formatValue: (value: number, unitSystem: UnitSystem) => string;
  formatAxis: (value: number, unitSystem: UnitSystem) => string;
};


const integerFormat = new Intl.NumberFormat("en-US");

export const WELLNESS_METRICS: Record<
  WellnessMetricId,
  WellnessMetricDefinition
> = {
  hrv: {
    id: "hrv",
    label: "HRV",
    description: "Heart rate variability",
    color: "var(--chart-ctl)",
    getValue: (day) => day.hrv,
    formatValue: (value) => `${Math.round(value)} ms`,
    formatAxis: (value) => String(Math.round(value)),
  },
  restingHeartRate: {
    id: "restingHeartRate",
    label: "Resting HR",
    description: "Resting heart rate",
    color: "var(--chart-atl)",
    getValue: (day) => day.restingHeartRate,
    formatValue: (value) => `${Math.round(value)} bpm`,
    formatAxis: (value) => String(Math.round(value)),
  },
  sleep: {
    id: "sleep",
    label: "Sleep",
    description: "Time asleep",
    color: "var(--chart-tsb)",
    getValue: (day) =>
      day.sleepSeconds !== null ? day.sleepSeconds / 3_600 : null,
    formatValue: (value) => formatDurationShort(value * 3_600),
    formatAxis: (value) =>
      value >= 10 ? String(Math.round(value)) : value.toFixed(1),
  },
  sleepScore: {
    id: "sleepScore",
    label: "Sleep score",
    description: "Sleep quality score",
    color: "var(--chart-sleep-score)",
    getValue: (day) => day.sleepScore,
    formatValue: (value) => String(Math.round(value)),
    formatAxis: (value) => String(Math.round(value)),
  },
  steps: {
    id: "steps",
    label: "Steps",
    description: "Daily steps",
    color: "var(--chart-steps)",
    getValue: (day) => day.steps,
    formatValue: (value) => integerFormat.format(Math.round(value)),
    formatAxis: (value) => {
      if (value < 1_000) return String(Math.round(value));
      const thousands = value / 1_000;
      if (thousands >= 10) return `${Math.round(thousands)}k`;
      return `${thousands.toFixed(1).replace(/\.0$/, "")}k`;
    },
  },
  weight: {
    id: "weight",
    label: "Weight",
    description: "Body weight",
    color: "var(--chart-elevation)",
    getValue: (day, unitSystem) =>
      day.weightKg !== null
        ? unitSystem === "imperial"
          ? day.weightKg * POUNDS_PER_KG
          : day.weightKg
        : null,
    formatValue: (value, unitSystem) =>
      `${value.toFixed(1)} ${unitSystem === "imperial" ? "lb" : "kg"}`,
    formatAxis: (value) => value.toFixed(1),
  },
  bodyFat: {
    id: "bodyFat",
    label: "Body fat",
    description: "Body fat percentage",
    color: "var(--chart-cadence)",
    getValue: (day) => day.bodyFatPercent ?? null,
    formatValue: (value) => `${value.toFixed(1)}%`,
    formatAxis: (value) => value.toFixed(0),
  },
  readiness: {
    id: "readiness",
    label: "Readiness",
    description: "Readiness score",
    color: "var(--chart-cadence)",
    getValue: (day) => day.readiness,
    formatValue: (value) => String(Math.round(value)),
    formatAxis: (value) => String(Math.round(value)),
  },
};

export function getWellnessMetric(
  id: WellnessMetricId,
): WellnessMetricDefinition {
  return WELLNESS_METRICS[id];
}

export type WellnessTrendPoint = {
  date: DateKey;
  timeMs: number;
  value: number | null;
  rolling: number | null;
};

export type WellnessMetricSeries = {
  id: WellnessMetricId;
  points: WellnessTrendPoint[];
  latest: WellnessTrendPoint | null;
  rolling: number | null;
};

const MAX_TREND_POINTS = 600;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function downsampleTrend(
  points: readonly WellnessTrendPoint[],
  maxPoints: number,
): WellnessTrendPoint[] {
  if (points.length <= maxPoints) return [...points];
  const indexSet = new Set<number>();
  const last = points.length - 1;
  for (let index = 0; index < maxPoints; index += 1) {
    indexSet.add(Math.round((index * last) / (maxPoints - 1)));
  }
  const valueCount = points.reduce(
    (count, point) => count + (point.value !== null ? 1 : 0),
    0,
  );
  // Sparse metrics such as weight keep every real reading.
  if (valueCount <= maxPoints / 2) {
    points.forEach((point, index) => {
      if (point.value !== null) indexSet.add(index);
    });
  }
  return [...indexSet]
    .sort((a, b) => a - b)
    .map((index) => points[index])
    .filter((point): point is WellnessTrendPoint => point !== undefined);
}

/**
 * Build daily values and a 7-day rolling average for each wellness metric.
 * Records may include a short lookback before the range so the rolling
 * average is complete at the first displayed day. Metrics without data return
 * an empty series.
 */
export function buildWellnessSeries(
  records: readonly WellnessDay[],
  range: DateRange,
  unitSystem: UnitSystem,
): WellnessMetricSeries[] {
  const validRecords = records.filter(
    (record) => isValidDateKey(record.date) && record.date <= range.to,
  );

  return WELLNESS_METRIC_IDS.map((id) => {
    const definition = WELLNESS_METRICS[id];
    const values = new Map<DateKey, number>();
    for (const record of validRecords) {
      const value = definition.getValue(record, unitSystem);
      if (value !== null && Number.isFinite(value)) {
        values.set(record.date, value);
      }
    }

    const datesInRange = [...values.keys()]
      .filter((date) => date >= range.from && date <= range.to)
      .sort();
    const firstInRange = datesInRange[0];
    if (!firstInRange) {
      return { id, points: [], latest: null, rolling: null };
    }

    const firstDate = range.from === MIN_DATE_KEY ? firstInRange : range.from;
    const days = eachDayKey(firstDate, range.to);
    const points: WellnessTrendPoint[] = [];

    for (const day of days) {
      const value = values.get(day) ?? null;
      let sum = 0;
      let count = 0;
      for (let offset = 0; offset < 7; offset += 1) {
        const windowValue = values.get(addDays(day, -offset));
        if (windowValue !== undefined) {
          sum += windowValue;
          count += 1;
        }
      }
      points.push({
        date: day,
        timeMs: dateKeyToUtcMs(day),
        value: value !== null ? round2(value) : null,
        rolling: count > 0 ? round2(sum / count) : null,
      });
    }

    let latest: WellnessTrendPoint | null = null;
    for (let index = points.length - 1; index >= 0; index -= 1) {
      const point = points[index];
      if (point && point.value !== null) {
        latest = point;
        break;
      }
    }

    return {
      id,
      points: downsampleTrend(points, MAX_TREND_POINTS),
      latest,
      rolling: latest?.rolling ?? null,
    };
  });
}

export function formatWellnessValue(
  id: WellnessMetricId,
  value: number,
  unitSystem: UnitSystem,
): string {
  return WELLNESS_METRICS[id].formatValue(value, unitSystem);
}

export function formatWellnessAxisTick(
  id: WellnessMetricId,
  value: number,
  unitSystem: UnitSystem,
): string {
  return WELLNESS_METRICS[id].formatAxis(value, unitSystem);
}

export type WellnessMetricSummary = {
  id: WellnessMetricId;
  latestValue: number | null;
  latestDate: DateKey | null;
  /** Mean of the 7 days ending on the latest reading day. */
  average7: number | null;
  /** Mean of the 28 days before the latest 7-day window. */
  baseline28: number | null;
  rangeAverage: number | null;
  rangeMin: number | null;
  rangeMax: number | null;
  /** Percent change of the 7-day average against the 4-week baseline. */
  baselineChangePct: number | null;
};

/**
 * Summary numbers for each wellness metric: latest reading, 7-day average,
 * 4-week baseline, and the range low, high, and average. Records may include
 * a short lookback before the range so the windows are complete.
 */
export function buildWellnessSummaries(
  records: readonly WellnessDay[],
  range: DateRange,
  unitSystem: UnitSystem,
): WellnessMetricSummary[] {
  const validRecords = records.filter(
    (record) => isValidDateKey(record.date) && record.date <= range.to,
  );

  return WELLNESS_METRIC_IDS.map((id) => {
    const definition = WELLNESS_METRICS[id];
    const values = new Map<DateKey, number>();
    for (const record of validRecords) {
      const value = definition.getValue(record, unitSystem);
      if (value !== null && Number.isFinite(value)) {
        values.set(record.date, value);
      }
    }

    let latestDate: DateKey | null = null;
    for (const date of values.keys()) {
      if (latestDate === null || date > latestDate) latestDate = date;
    }

    const windowMean = (
      from: DateKey,
      to: DateKey,
      minCount: number,
    ): number | null => {
      let sum = 0;
      let count = 0;
      for (let day = from; day <= to; day = addDays(day, 1)) {
        const value = values.get(day);
        if (value === undefined) continue;
        sum += value;
        count += 1;
      }
      return count >= minCount ? round2(sum / count) : null;
    };

    let rangeSum = 0;
    let rangeCount = 0;
    let rangeMin: number | null = null;
    let rangeMax: number | null = null;
    for (const [date, value] of values) {
      if (date < range.from || date > range.to) continue;
      rangeSum += value;
      rangeCount += 1;
      if (rangeMin === null || value < rangeMin) rangeMin = value;
      if (rangeMax === null || value > rangeMax) rangeMax = value;
    }

    const latestValue = latestDate ? (values.get(latestDate) ?? null) : null;
    const average7 = latestDate
      ? windowMean(addDays(latestDate, -6), latestDate, 1)
      : null;
    const baseline28 = latestDate
      ? windowMean(addDays(latestDate, -34), addDays(latestDate, -7), 3)
      : null;
    const baselineChangePct =
      average7 !== null && baseline28 !== null && baseline28 > 0
        ? round2(((average7 - baseline28) / baseline28) * 100)
        : null;

    return {
      id,
      latestValue: latestValue !== null ? round2(latestValue) : null,
      latestDate,
      average7,
      baseline28,
      rangeAverage: rangeCount > 0 ? round2(rangeSum / rangeCount) : null,
      rangeMin,
      rangeMax,
      baselineChangePct,
    };
  });
}

export type WellnessBalancePoint = {
  id: WellnessMetricId;
  label: string;
  average7: number;
  baseline28: number;
  /** 7-day average as a percent of the 4-week baseline. 100 is on baseline. */
  ratioPct: number;
  changePct: number;
};

/** Metrics with both a 7-day average and a 4-week baseline, ready to compare. */
export function buildWellnessBalance(
  summaries: readonly WellnessMetricSummary[],
): WellnessBalancePoint[] {
  const points: WellnessBalancePoint[] = [];
  for (const summary of summaries) {
    if (
      summary.average7 === null ||
      summary.baseline28 === null ||
      summary.baseline28 <= 0 ||
      summary.baselineChangePct === null
    ) {
      continue;
    }
    points.push({
      id: summary.id,
      label: getWellnessMetric(summary.id).label,
      average7: summary.average7,
      baseline28: summary.baseline28,
      ratioPct: round2((summary.average7 / summary.baseline28) * 100),
      changePct: summary.baselineChangePct,
    });
  }
  return points;
}

/** Signed percent such as "+6%" or "−4%". */
export function formatWellnessDeltaPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const rounded = Math.round(value);
  if (rounded === 0) return "0%";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded)}%`;
}
