"use client";

import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartTooltipCard } from "@/components/fitness/chart-tooltip";
import {
  formatDayMonth,
  formatDayShort,
  formatMonthShortYear,
} from "@/lib/calendar-format";
import {
  dateKeyToUtcMs,
  utcMsToDateKey,
  type DateKey,
} from "@/lib/date-keys";
import {
  formatPatternAxisTick,
  formatPatternValue,
  type PatternHistogram,
  type PatternMetricId,
  type PatternTrendPoint,
} from "@/lib/pattern-analysis";
import type { UnitSystem } from "@/lib/units";
import { AXIS_TICK, axisTicks, formatRange } from "./pattern-utils";

type HistogramTooltipProps = {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: { from: number; to: number; count: number } }>;
};

function HistogramTooltip({
  active,
  payload,
  metricId,
  unitSystem,
}: HistogramTooltipProps & {
  metricId: PatternMetricId;
  unitSystem: UnitSystem;
}) {
  const bin = active ? payload?.[0]?.payload : undefined;
  if (!bin) return null;
  return (
    <ChartTooltipCard
      title={formatRange(metricId, bin.from, bin.to, unitSystem)}
      subtitle="Value range"
      items={[
        {
          key: "count",
          label: "Activities",
          value: String(bin.count),
          color: "var(--zone-2)",
        },
      ]}
    />
  );
}

export function PatternHistogramChart({
  histogram,
  metricId,
  unitSystem,
}: {
  histogram: PatternHistogram;
  metricId: PatternMetricId;
  unitSystem: UnitSystem;
}) {
  const first = histogram.bins[0];
  const last = histogram.bins[histogram.bins.length - 1];
  if (!first || !last) return null;
  const domainStart = first.from < last.to ? first.from : last.to;
  const domainEnd = first.from < last.to ? last.to : first.from;
  return (
    <div className="summary-chart h-[220px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={[...histogram.bins]}
          margin={{ top: 12, right: 10, bottom: 0, left: -8 }}
          accessibilityLayer
        >
          <CartesianGrid
            vertical={false}
            stroke="var(--chart-grid)"
            strokeDasharray="3 6"
          />
          <XAxis
            dataKey="center"
            type="number"
            scale="linear"
            domain={[domainStart, domainEnd]}
            allowDecimals
            tickLine={false}
            axisLine={false}
            tick={AXIS_TICK}
            tickFormatter={(value: number) => formatPatternAxisTick(metricId, value)}
            minTickGap={24}
            tickMargin={8}
          />
          <YAxis
            width={36}
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            tick={AXIS_TICK}
            tickFormatter={(value: number) => String(Math.round(value))}
          />
          <Tooltip
            cursor={{ fill: "var(--chart-highlight)" }}
            wrapperStyle={{ outline: "none" }}
            isAnimationActive={false}
            content={<HistogramTooltip metricId={metricId} unitSystem={unitSystem} />}
          />
          <Bar
            dataKey="count"
            name="Activities"
            fill="var(--zone-2)"
            radius={[4, 4, 0, 0]}
            maxBarSize={56}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

type TrendPoint = PatternTrendPoint & { timeMs: number };

type TrendTooltipProps = {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: TrendPoint }>;
};

function TrendTooltip({
  active,
  payload,
  metricId,
  unitSystem,
}: TrendTooltipProps & {
  metricId: PatternMetricId;
  unitSystem: UnitSystem;
}) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <ChartTooltipCard
      title={formatDayShort(point.date, true)}
      subtitle="Session and 5-session moving average"
      items={[
        {
          key: "value",
          label: "Session",
          value: formatPatternValue(metricId, point.value, unitSystem),
          color: "var(--chart-pace)",
        },
        {
          key: "average",
          label: "Moving average",
          value:
            point.movingAverage === null
              ? "—"
              : formatPatternValue(metricId, point.movingAverage, unitSystem),
          color: "var(--chart-ctl)",
        },
      ]}
    />
  );
}

export function PatternTrendChart({
  points,
  metricId,
  unitSystem,
}: {
  points: readonly PatternTrendPoint[];
  metricId: PatternMetricId;
  unitSystem: UnitSystem;
}) {
  const data = useMemo<TrendPoint[]>(
    () =>
      points
        .map((point) => ({
          ...point,
          timeMs: dateKeyToUtcMs(point.date),
        }))
        .sort((a, b) => a.timeMs - b.timeMs),
    [points],
  );
  const first = data[0];
  const last = data[data.length - 1];
  if (!first || !last) return null;

  const multiYear = last.timeMs - first.timeMs > 366 * 86_400_000;
  const domainStart =
    first.timeMs === last.timeMs ? first.timeMs - 86_400_000 : first.timeMs;
  const domainEnd =
    first.timeMs === last.timeMs ? last.timeMs + 86_400_000 : last.timeMs;
  const tickFormatter = (value: number) => {
    const key: DateKey = utcMsToDateKey(value);
    return multiYear ? formatMonthShortYear(key) : formatDayMonth(key);
  };

  let low = Infinity;
  let high = -Infinity;
  for (const point of data) {
    low = Math.min(low, point.value);
    high = Math.max(high, point.value);
    if (point.movingAverage !== null) {
      low = Math.min(low, point.movingAverage);
      high = Math.max(high, point.movingAverage);
    }
  }
  if (!Number.isFinite(low) || !Number.isFinite(high)) return null;
  if (high - low < 1e-9) {
    const pad = Math.abs(low) > 0 ? Math.abs(low) * 0.05 : 1;
    low -= pad;
    high += pad;
  } else {
    const pad = (high - low) * 0.08;
    low -= pad;
    high += pad;
  }
  const ticks = axisTicks(low, high);
  const domainLow = ticks[0] ?? low;
  const domainHigh = ticks[ticks.length - 1] ?? high;

  return (
    <div className="summary-chart h-[260px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          data={data}
          margin={{ top: 12, right: 10, bottom: 0, left: -8 }}
          accessibilityLayer
        >
          <CartesianGrid
            vertical={false}
            stroke="var(--chart-grid)"
            strokeDasharray="3 6"
          />
          <XAxis
            dataKey="timeMs"
            type="number"
            scale="time"
            domain={[domainStart, domainEnd]}
            tickLine={false}
            axisLine={false}
            tick={AXIS_TICK}
            tickFormatter={tickFormatter}
            minTickGap={32}
            tickMargin={8}
          />
          <YAxis
            width={46}
            tickLine={false}
            axisLine={false}
            tick={AXIS_TICK}
            tickFormatter={(value: number) => formatPatternAxisTick(metricId, value)}
            domain={[domainLow, domainHigh]}
            ticks={ticks}
          />
          <Tooltip
            cursor={{
              stroke: "var(--chart-cursor)",
              strokeDasharray: "3 3",
              strokeWidth: 1,
            }}
            wrapperStyle={{ outline: "none" }}
            isAnimationActive={false}
            content={<TrendTooltip metricId={metricId} unitSystem={unitSystem} />}
          />
          <Scatter
            dataKey="value"
            name="Session"
            fill="var(--chart-pace)"
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="movingAverage"
            name="Moving average"
            stroke="var(--chart-ctl)"
            strokeWidth={2.25}
            dot={false}
            activeDot={{ r: 3.5, strokeWidth: 0 }}
            connectNulls
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
