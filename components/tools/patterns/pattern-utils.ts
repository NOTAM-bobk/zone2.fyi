import {
  formatPatternValue,
  type PatternMetricId,
} from "@/lib/pattern-analysis";
import type { UnitSystem } from "@/lib/units";

export type PatternRangeId = "3m" | "6m" | "1y" | "all";

export const PATTERN_RANGE_OPTIONS: readonly {
  value: PatternRangeId;
  label: string;
}[] = [
  { value: "3m", label: "3 mo" },
  { value: "6m", label: "6 mo" },
  { value: "1y", label: "1 yr" },
  { value: "all", label: "All" },
];

export const AXIS_TICK = { fill: "var(--chart-axis)", fontSize: 11 };

/** Join two formatted values and keep a shared unit only once. */
export function formatRange(
  metricId: PatternMetricId,
  low: number,
  high: number,
  unitSystem: UnitSystem,
): string {
  const first = formatPatternValue(metricId, low, unitSystem);
  const second = formatPatternValue(metricId, high, unitSystem);
  const lastSpace = second.lastIndexOf(" ");
  if (lastSpace > 0) {
    const suffix = second.slice(lastSpace);
    if (first.endsWith(suffix)) {
      return `${first.slice(0, first.length - suffix.length)}–${second}`;
    }
  }
  return `${first} – ${second}`;
}

function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const exponent = Math.floor(Math.log10(raw));
  const magnitude = 10 ** exponent;
  const fraction = raw / magnitude;
  let nice: number;
  if (fraction <= 1) nice = 1;
  else if (fraction <= 2) nice = 2;
  else if (fraction <= 2.5) nice = 2.5;
  else if (fraction <= 5) nice = 5;
  else nice = 10;
  return nice * magnitude;
}

/** Nice axis ticks that cover both the low and high ends of the data. */
export function axisTicks(low: number, high: number, target = 4): number[] {
  const span = high - low;
  if (!(span > 0) || !Number.isFinite(span)) return [low];
  const step = niceStep(span / target);
  const start = Math.floor(low / step + 1e-9) * step;
  const end = Math.ceil(high / step - 1e-9) * step;
  const ticks: number[] = [];
  for (
    let value = start;
    value <= end + step * 0.001 && ticks.length < 12;
    value += step
  ) {
    ticks.push(Number(value.toFixed(6)));
  }
  if (ticks.length < 2) {
    ticks.push(Number((start + step).toFixed(6)));
  }
  return ticks;
}
