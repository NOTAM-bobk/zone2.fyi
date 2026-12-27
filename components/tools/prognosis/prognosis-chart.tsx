"use client";

import {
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
import { Skeleton } from "@/components/ui/skeleton";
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
import { formatVo2 } from "./prognosis-format";

export type ShapeChartPoint = {
  timeMs: number;
  date: DateKey;
  value: number;
  trend: number;
  count: number;
};

function shapeTick(value: number, multiYear: boolean): string {
  const key = utcMsToDateKey(value);
  return multiYear ? formatMonthShortYear(key) : formatDayMonth(key);
}

export function PrognosisSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading prognosis" className="space-y-4">
      <span className="sr-only">Loading prognosis...</span>
      <div aria-hidden="true">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-28 w-full" rounded="2xl" />
          ))}
        </div>
        <Skeleton className="mt-4 h-[280px] w-full" rounded="2xl" />
        <Skeleton className="mt-4 h-[240px] w-full" rounded="2xl" />
      </div>
    </div>
  );
}

function ShapeTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: ShapeChartPoint }>;
}) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <ChartTooltipCard
      title={formatDayShort(point.date, true)}
      subtitle="Effective VO2max"
      items={[
        {
          key: "run",
          label: "Run estimate",
          value: formatVo2(point.value),
          color: "var(--chart-pace)",
        },
        {
          key: "shape",
          label: "30-day shape",
          value: formatVo2(point.trend),
          color: "var(--chart-ctl)",
        },
        {
          key: "count",
          label: "Runs in window",
          value: String(point.count),
        },
      ]}
    />
  );
}

export function Vo2maxShapeChart({
  points,
}: {
  points: readonly ShapeChartPoint[];
}) {
  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];
  if (!firstPoint || !lastPoint) return null;

  const multiYear = lastPoint.timeMs - firstPoint.timeMs > 366 * 86_400_000;
  const domainStart =
    firstPoint.timeMs === lastPoint.timeMs
      ? firstPoint.timeMs - 86_400_000
      : firstPoint.timeMs;
  const domainEnd =
    firstPoint.timeMs === lastPoint.timeMs
      ? lastPoint.timeMs + 86_400_000
      : lastPoint.timeMs;
  let minVo2 = Infinity;
  let maxVo2 = -Infinity;
  for (const point of points) {
    minVo2 = Math.min(minVo2, point.value, point.trend);
    maxVo2 = Math.max(maxVo2, point.value, point.trend);
  }
  const lowVo2 = Math.max(20, minVo2 - 2);
  const highVo2 = Math.min(85, maxVo2 + 2);
  const span = Math.max(highVo2 - lowVo2, 4);
  const yStep = span <= 12 ? 2 : span <= 25 ? 5 : 10;
  const yMin = Math.max(20, Math.floor(lowVo2 / yStep) * yStep);
  const yMax = Math.max(
    yMin + yStep,
    Math.min(85, Math.ceil(highVo2 / yStep) * yStep),
  );
  const yTicks: number[] = [];
  for (let value = yMin; value <= yMax; value += yStep) yTicks.push(value);
  if (yTicks[yTicks.length - 1] !== yMax) yTicks.push(yMax);
  const chartData = points.map((point) => ({
    timeMs: dateKeyToUtcMs(point.date),
    date: point.date,
    value: point.value,
    trend: point.trend,
    count: point.count,
  }));

  return (
    <section
      aria-labelledby="prognosis-shape-heading"
      className="min-w-0 lg:col-span-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3
          id="prognosis-shape-heading"
          className="text-sm font-semibold text-on-surface"
        >
          VO2max shape
        </h3>
        <p className="text-xs text-muted">
          Each dot is one run · line is the 30-day average
        </p>
      </div>
      <ul
        aria-label="Chart legend"
        className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted"
      >
        <li className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2 rounded-full bg-[var(--chart-pace)]"
          />
          Run estimate
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-0.5 w-4 rounded-full bg-[var(--chart-ctl)]"
          />
          30-day shape
        </li>
      </ul>
      <div className="summary-chart mt-2 h-[260px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={chartData}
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
              tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
              tickFormatter={(value: number) => shapeTick(value, multiYear)}
              minTickGap={44}
              tickMargin={8}
            />
            <YAxis
              width={36}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
              domain={[yMin, yMax]}
              ticks={yTicks}
              allowDecimals={false}
            />
            <Tooltip
              cursor={{
                stroke: "var(--chart-cursor)",
                strokeDasharray: "3 3",
                strokeWidth: 1,
              }}
              content={<ShapeTooltip />}
              wrapperStyle={{ outline: "none" }}
              isAnimationActive={false}
            />
            <Scatter
              dataKey="value"
              name="Run estimate"
              fill="var(--chart-pace)"
              shape="circle"
              isAnimationActive={false}
            />
            <Line
              type="monotone"
              dataKey="trend"
              name="30-day shape"
              stroke="var(--chart-ctl)"
              strokeWidth={2.25}
              dot={false}
              activeDot={{ r: 3.5, strokeWidth: 0 }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
