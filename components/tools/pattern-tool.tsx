"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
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
import { BarChart3, Lightbulb } from "lucide-react";
import { ChartTooltipCard } from "@/components/fitness/chart-tooltip";
import { EmptyPanel } from "@/components/fitness/empty-panel";
import { SectionError } from "@/components/fitness/section-error";
import { buttonClassName } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { inputClassName } from "@/components/ui/secret-input";
import { Skeleton } from "@/components/ui/skeleton";
import { useFitnessActivities } from "@/hooks/use-fitness-data";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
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
import { getFitnessRange } from "@/lib/fitness";
import {
  buildPatternGroups,
  buildPatternHistogram,
  buildPatternRows,
  buildPatternTrend,
  describePatternInsights,
  formatPatternAxisTick,
  formatPatternValue,
  PATTERN_GROUP_OPTIONS,
  PATTERN_METRICS,
  summarizeBoxPlot,
  type PatternGroup,
  type PatternGroupId,
  type PatternHistogram,
  type PatternMetricId,
  type PatternTrendPoint,
} from "@/lib/pattern-analysis";
import type { UnitSystem } from "@/lib/units";
import { cn } from "@/lib/utils";

type PatternRangeId = "3m" | "6m" | "1y" | "all";

const PATTERN_RANGE_OPTIONS: readonly {
  value: PatternRangeId;
  label: string;
}[] = [
  { value: "3m", label: "3 mo" },
  { value: "6m", label: "6 mo" },
  { value: "1y", label: "1 yr" },
  { value: "all", label: "All" },
];

const AXIS_TICK = { fill: "var(--chart-axis)", fontSize: 11 };

/** Join two formatted values and keep a shared unit only once. */
function formatRange(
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

function axisTicks(low: number, high: number, target = 4): number[] {
  const span = high - low;
  if (!(span > 0)) return [low];
  const step = niceStep(span / target);
  const start = Math.floor(low / step) * step;
  const ticks: number[] = [];
  for (
    let value = start;
    value <= high + step * 0.001 && ticks.length < 9;
    value += step
  ) {
    ticks.push(Number(value.toFixed(6)));
  }
  if (ticks.length < 2) ticks.push(high);
  return ticks;
}

/* -------------------------------------------------------------------------- */
/* Box plots                                                                  */
/* -------------------------------------------------------------------------- */

function PatternBoxPlot({
  groups,
  metricId,
}: {
  groups: readonly PatternGroup[];
  metricId: PatternMetricId;
}) {
  if (groups.length === 0) return null;

  let low = Infinity;
  let high = -Infinity;
  for (const group of groups) {
    const { summary } = group;
    low = Math.min(low, summary.lowerWhisker, summary.min);
    high = Math.max(high, summary.upperWhisker, summary.max);
  }
  if (!Number.isFinite(low) || !Number.isFinite(high)) return null;
  if (high - low < 1e-9) {
    const pad = Math.abs(low) > 0 ? Math.abs(low) * 0.05 : 1;
    low -= pad;
    high += pad;
  }

  const ticks = axisTicks(low, high);
  const domainLow = ticks[0] ?? low;
  const domainHigh = ticks[ticks.length - 1] ?? high;

  const top = 16;
  const plotHeight = 196;
  const bottom = 40;
  const longestLabel = groups.reduce(
    (length, group) => Math.max(length, group.label.length),
    0,
  );
  const columnWidth = Math.max(58, Math.min(112, longestLabel * 6.6 + 18));
  const left = 60;
  const right = 14;
  const width = Math.max(320, left + groups.length * columnWidth + right);
  const height = top + plotHeight + bottom;
  const boxWidth = Math.min(34, columnWidth * 0.46);

  const y = (value: number) =>
    top + ((domainHigh - value) / (domainHigh - domainLow)) * plotHeight;

  return (
    <div className="overflow-x-auto rounded-2xl border border-outline bg-surface-muted/30 p-2">
      <svg
        role="img"
        aria-label={`Box plot of ${metricId} by group across ${groups.length} groups`}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="block max-w-none"
      >
        <title>Box plots by group</title>
        {ticks.map((tick) => {
          const yPos = y(tick);
          return (
            <g key={tick}>
              <line
                x1={left}
                x2={width - right}
                y1={yPos}
                y2={yPos}
                stroke="var(--chart-grid)"
                strokeDasharray="3 6"
              />
              <text
                x={left - 8}
                y={yPos}
                textAnchor="end"
                dominantBaseline="middle"
                fontSize={11}
                fill="var(--chart-axis)"
                className="tnum"
              >
                {formatPatternAxisTick(metricId, tick)}
              </text>
            </g>
          );
        })}
        <line
          x1={left}
          x2={left}
          y1={top}
          y2={top + plotHeight}
          stroke="var(--chart-grid)"
        />

        {groups.map((group, index) => {
          const { summary } = group;
          const center = left + index * columnWidth + columnWidth / 2;
          const boxLeft = center - boxWidth / 2;
          const q3Y = y(summary.q3);
          const q1Y = y(summary.q1);
          const boxHeight = Math.max(2, q1Y - q3Y);
          const medianY = y(summary.median);
          const meanY = y(summary.mean);
          return (
            <g key={group.key}>
              {/* Whiskers */}
              <line
                x1={center}
                x2={center}
                y1={y(summary.upperWhisker)}
                y2={q3Y}
                stroke="var(--chart-pace)"
                strokeWidth={1.4}
              />
              <line
                x1={center}
                x2={center}
                y1={q1Y}
                y2={y(summary.lowerWhisker)}
                stroke="var(--chart-pace)"
                strokeWidth={1.4}
              />
              <line
                x1={center - boxWidth * 0.3}
                x2={center + boxWidth * 0.3}
                y1={y(summary.upperWhisker)}
                y2={y(summary.upperWhisker)}
                stroke="var(--chart-pace)"
                strokeWidth={1.4}
              />
              <line
                x1={center - boxWidth * 0.3}
                x2={center + boxWidth * 0.3}
                y1={y(summary.lowerWhisker)}
                y2={y(summary.lowerWhisker)}
                stroke="var(--chart-pace)"
                strokeWidth={1.4}
              />
              {/* Box */}
              <rect
                x={boxLeft}
                y={q3Y}
                width={boxWidth}
                height={boxHeight}
                rx={2}
                fill="var(--chart-pace)"
                fillOpacity={0.16}
                stroke="var(--chart-pace)"
                strokeWidth={1.5}
              />
              {/* Median */}
              <line
                x1={boxLeft}
                x2={boxLeft + boxWidth}
                y1={medianY}
                y2={medianY}
                stroke="var(--chart-ctl)"
                strokeWidth={2}
              />
              {/* Mean */}
              <circle
                cx={center}
                cy={meanY}
                r={2.3}
                fill="var(--surface)"
                stroke="var(--chart-ctl)"
                strokeWidth={1.4}
              />
              {/* Outliers */}
              {summary.outliers.map((value, outlierIndex) => (
                <circle
                  key={`${group.key}-outlier-${outlierIndex}`}
                  cx={center}
                  cy={y(value)}
                  r={2.4}
                  fill="var(--chart-ctl)"
                />
              ))}
              <text
                x={center}
                y={top + plotHeight + 20}
                textAnchor="middle"
                fontSize={11}
                fill="var(--chart-axis)"
                fontWeight={500}
              >
                {group.label}
              </text>
              <text
                x={center}
                y={top + plotHeight + 33}
                textAnchor="middle"
                fontSize={10}
                fill="var(--chart-axis)"
                opacity={0.75}
                className="tnum"
              >
                n={summary.count}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function BoxPlotLegend() {
  return (
    <ul
      aria-label="Box plot legend"
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.7rem] text-muted"
    >
      <li className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="h-3 w-3.5 rounded-sm border border-[var(--chart-pace)] bg-[color-mix(in_oklab,var(--chart-pace)_18%,transparent)]"
        />
        Middle 50%
      </li>
      <li className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="h-0.5 w-4 rounded-full bg-[var(--chart-ctl)]"
        />
        Median
      </li>
      <li className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="size-2 rounded-full border border-[var(--chart-ctl)] bg-surface"
        />
        Mean
      </li>
      <li className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="h-0.5 w-3 rounded-full bg-[var(--chart-pace)]"
        />
        Whiskers (1.5× IQR)
      </li>
      <li className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="size-1.5 rounded-full bg-[var(--chart-ctl)]"
        />
        Outliers
      </li>
    </ul>
  );
}

/* -------------------------------------------------------------------------- */
/* Histogram                                                                  */
/* -------------------------------------------------------------------------- */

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

function PatternHistogramChart({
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
            minTickGap={18}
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

/* -------------------------------------------------------------------------- */
/* Trend                                                                      */
/* -------------------------------------------------------------------------- */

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

function PatternTrendChart({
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
            minTickGap={28}
            tickMargin={8}
          />
          <YAxis
            width={46}
            tickLine={false}
            axisLine={false}
            tick={AXIS_TICK}
            tickFormatter={(value: number) => formatPatternAxisTick(metricId, value)}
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

/* -------------------------------------------------------------------------- */
/* Tool                                                                       */
/* -------------------------------------------------------------------------- */

function PatternSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading pattern analysis" className="space-y-4">
      <span className="sr-only">Loading pattern analysis...</span>
      <div aria-hidden="true">
        <div className="grid gap-3 sm:grid-cols-2">
          <Skeleton className="h-11 w-full" rounded="lg" />
          <Skeleton className="h-11 w-full" rounded="lg" />
        </div>
        <Skeleton className="mt-4 h-[280px] w-full" rounded="2xl" />
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          <Skeleton className="h-[240px] w-full" rounded="2xl" />
          <Skeleton className="h-[240px] w-full" rounded="2xl" />
        </div>
      </div>
    </div>
  );
}

function ChartCard({
  headingId,
  title,
  subtitle,
  children,
}: {
  headingId: string;
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={headingId}
      className="min-w-0 rounded-2xl border border-outline bg-surface-muted/30 p-4"
    >
      <div className="mb-3">
        <h3 id={headingId} className="text-sm font-semibold text-on-surface">
          {title}
        </h3>
        <p className="mt-0.5 text-xs text-muted">{subtitle}</p>
      </div>
      {children}
    </section>
  );
}

export function PatternTool({
  intervalsConnected = true,
}: {
  intervalsConnected?: boolean;
  filesOnly?: boolean;
}) {
  const today = useTodayKey();
  const unitSystem = useUnitSystem();
  const [metricId, setMetricId] = useState<PatternMetricId>("heartRate");
  const [groupById, setGroupById] = useState<PatternGroupId>("weekday");
  const [rangeId, setRangeId] = useState<PatternRangeId>("6m");

  const range = useMemo(
    () =>
      today && intervalsConnected ? getFitnessRange(rangeId, today) : null,
    [intervalsConnected, rangeId, today],
  );
  const query = useFitnessActivities(range);
  const activities = useMemo(() => query.data ?? [], [query.data]);

  const rows = useMemo(
    () => buildPatternRows(activities, metricId, unitSystem),
    [activities, metricId, unitSystem],
  );
  const groups = useMemo(
    () => buildPatternGroups(rows, groupById, unitSystem),
    [groupById, rows, unitSystem],
  );
  const overall = useMemo(
    () => summarizeBoxPlot(rows.map((row) => row.value)),
    [rows],
  );
  const histogram = useMemo(
    () => buildPatternHistogram(rows.map((row) => row.value)),
    [rows],
  );
  const trend = useMemo(() => buildPatternTrend(rows), [rows]);
  const insights = useMemo(
    () => describePatternInsights(groups, metricId, groupById, unitSystem),
    [groupById, groups, metricId, unitSystem],
  );

  const metric = PATTERN_METRICS.find((item) => item.id === metricId);
  const groupOption = PATTERN_GROUP_OPTIONS.find(
    (option) => option.value === groupById,
  );
  const metricLabel = metric?.label ?? "Metric";

  let content: React.ReactNode;
  if (!intervalsConnected) {
    content = (
      <EmptyPanel
        pose="plan"
        icon={BarChart3}
        title="Connect intervals.icu to see patterns"
        body="Pattern analysis compares your sessions by weekday, month, sport, and distance band using the activities from intervals.icu. Connect your account in settings, then come back."
      >
        <Link
          href="/settings"
          className={buttonClassName({ variant: "outline", size: "sm" })}
        >
          Open settings
        </Link>
      </EmptyPanel>
    );
  } else if (!today || query.isPending) {
    content = <PatternSkeleton />;
  } else if (query.isError) {
    content = (
      <SectionError
        title="Pattern analysis could not load"
        error={query.error}
        onRetry={() => void query.refetch()}
        isRetrying={query.isFetching}
      />
    );
  } else if (rows.length === 0 || !overall || !histogram) {
    content = (
      <EmptyPanel
        pose="search"
        icon={BarChart3}
        title="No activities for this metric"
        body={
          metricId === "pace"
            ? "Pace patterns use runs only. Try a longer range or choose another metric."
            : "Try a longer range or choose another metric to see its distribution."
        }
      />
    );
  } else {
    content = (
      <div className="space-y-5">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl border border-outline bg-surface-muted/40 px-4 py-3">
            <dt className="text-xs font-medium text-muted">Activities</dt>
            <dd className="tnum mt-1 text-lg font-semibold text-on-surface">
              {overall.count}
            </dd>
          </div>
          <div className="rounded-2xl border border-outline bg-surface-muted/40 px-4 py-3">
            <dt className="text-xs font-medium text-muted">Median</dt>
            <dd className="tnum mt-1 text-lg font-semibold text-on-surface">
              {formatPatternValue(metricId, overall.median, unitSystem)}
            </dd>
          </div>
          <div className="rounded-2xl border border-outline bg-surface-muted/40 px-4 py-3">
            <dt className="text-xs font-medium text-muted">Mean</dt>
            <dd className="tnum mt-1 text-lg font-semibold text-on-surface">
              {formatPatternValue(metricId, overall.mean, unitSystem)}
            </dd>
          </div>
          <div className="rounded-2xl border border-outline bg-surface-muted/40 px-4 py-3">
            <dt className="text-xs font-medium text-muted">Middle 50%</dt>
            <dd className="tnum mt-1 text-lg font-semibold text-on-surface">
              {formatRange(metricId, overall.q1, overall.q3, unitSystem)}
            </dd>
          </div>
        </dl>

        {insights.length > 0 ? (
          <section
            aria-labelledby="pattern-insights-heading"
            className="rounded-2xl border border-outline bg-surface-container/50 p-4"
          >
            <h3
              id="pattern-insights-heading"
              className="flex items-center gap-2 text-sm font-semibold text-on-surface"
            >
              <Lightbulb
                aria-hidden="true"
                className="size-4 shrink-0 text-muted"
                strokeWidth={1.8}
              />
              What stands out
            </h3>
            <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-muted">
              {insights.map((insight, index) => (
                <li key={index}>{insight}</li>
              ))}
            </ul>
          </section>
        ) : null}

        <ChartCard
          headingId="pattern-box-heading"
          title={`${metricLabel} by ${groupOption?.label.toLowerCase() ?? "group"}`}
          subtitle="Distribution of each group. Boxes hold the middle half of sessions."
        >
          {groups.length > 0 ? (
            <>
              <div className="mb-3">
                <BoxPlotLegend />
              </div>
              <PatternBoxPlot groups={groups} metricId={metricId} />
            </>
          ) : (
            <p className="rounded-xl border border-dashed border-outline px-4 py-5 text-sm text-muted">
              No groups to plot for this combination. Try another grouping.
            </p>
          )}
        </ChartCard>

        <div className="grid gap-4 lg:grid-cols-2">
          <ChartCard
            headingId="pattern-histogram-heading"
            title="Distribution"
            subtitle="How many sessions land in each value range."
          >
            <PatternHistogramChart
              histogram={histogram}
              metricId={metricId}
              unitSystem={unitSystem}
            />
          </ChartCard>
          <ChartCard
            headingId="pattern-trend-heading"
            title="Trend over time"
            subtitle="Each dot is a session; the line is the 5-session average."
          >
            {trend.length > 0 ? (
              <PatternTrendChart
                points={trend}
                metricId={metricId}
                unitSystem={unitSystem}
              />
            ) : (
              <p className="rounded-xl border border-dashed border-outline px-4 py-5 text-sm text-muted">
                No sessions to plot yet.
              </p>
            )}
          </ChartCard>
        </div>

        <section
          aria-labelledby="pattern-table-heading"
          className="min-w-0 rounded-2xl border border-outline bg-surface-muted/30 p-4"
        >
          <div className="mb-3">
            <h3
              id="pattern-table-heading"
              className="text-sm font-semibold text-on-surface"
            >
              Group statistics
            </h3>
            <p className="mt-0.5 text-xs text-muted">
              Median, mean, and quartiles for every {groupOption?.label.toLowerCase() ?? "group"}.
            </p>
          </div>
          {groups.length > 0 ? (
            <div className="overflow-x-auto rounded-2xl border border-outline">
              <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                <caption className="sr-only">
                  {metricLabel} statistics by {groupOption?.label.toLowerCase() ?? "group"}
                </caption>
                <thead>
                  <tr className="bg-surface-container/60 text-xs font-medium text-muted">
                    <th scope="col" className="px-4 py-2.5">
                      {groupOption?.label ?? "Group"}
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right">
                      Activities
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right">
                      Median
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right">
                      Mean
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right">
                      Q1–Q3
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right">
                      Min–max
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      Outliers
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group) => (
                    <tr key={group.key} className="border-t border-outline">
                      <th
                        scope="row"
                        className="whitespace-nowrap px-4 py-2.5 font-medium text-on-surface"
                      >
                        {group.label}
                      </th>
                      <td className="tnum px-3 py-2.5 text-right text-muted">
                        {group.summary.count}
                      </td>
                      <td className="tnum px-3 py-2.5 text-right font-medium text-on-surface">
                        {formatPatternValue(metricId, group.summary.median, unitSystem)}
                      </td>
                      <td className="tnum px-3 py-2.5 text-right text-muted">
                        {formatPatternValue(metricId, group.summary.mean, unitSystem)}
                      </td>
                      <td className="tnum whitespace-nowrap px-3 py-2.5 text-right text-muted">
                        {formatRange(metricId, group.summary.q1, group.summary.q3, unitSystem)}
                      </td>
                      <td className="tnum whitespace-nowrap px-3 py-2.5 text-right text-muted">
                        {formatRange(metricId, group.summary.min, group.summary.max, unitSystem)}
                      </td>
                      <td
                        className={cn(
                          "tnum px-4 py-2.5 text-right",
                          group.summary.outliers.length > 0
                            ? "font-medium text-on-surface"
                            : "text-muted",
                        )}
                      >
                        {group.summary.outliers.length}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-outline px-4 py-5 text-sm text-muted">
              No groups to summarize for this combination.
            </p>
          )}
        </section>
      </div>
    );
  }

  return (
    <section
      aria-labelledby="pattern-heading"
      className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
    >
      <div>
        <h2
          id="pattern-heading"
          className="display-title text-[1.35rem] text-on-surface"
        >
          Patterns
        </h2>
        <p className="mt-0.5 max-w-2xl text-sm text-muted">
          Find how your training changes by weekday, month, sport, and distance.
          Pick a metric to compare distributions and trends.
        </p>
      </div>

      {intervalsConnected ? (
        <div className="mt-5 flex flex-col gap-4 border-t border-outline pt-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
            <div className="min-w-0 sm:max-w-xs sm:flex-1">
              <label
                htmlFor="pattern-metric"
                className="block text-xs font-medium text-muted"
              >
                Metric
              </label>
              <select
                id="pattern-metric"
                value={metricId}
                onChange={(event) =>
                  setMetricId(event.target.value as PatternMetricId)
                }
                className={cn(inputClassName(), "mt-1.5")}
              >
                {PATTERN_METRICS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
              {metric ? (
                <p className="mt-1.5 text-xs text-muted">{metric.description}</p>
              ) : null}
            </div>
            <div className="shrink-0">
              <span
                id="pattern-range-label"
                className="block text-xs font-medium text-muted"
              >
                Period
              </span>
              <SegmentedControl
                className="mt-1.5"
                name="pattern-range"
                value={rangeId}
                options={PATTERN_RANGE_OPTIONS}
                onChange={setRangeId}
                labelledBy="pattern-range-label"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <div>
              <span
                id="pattern-group-label"
                className="block text-xs font-medium text-muted"
              >
                Group by
              </span>
              <SegmentedControl
                className="mt-1.5"
                name="pattern-group"
                value={groupById}
                options={PATTERN_GROUP_OPTIONS}
                onChange={setGroupById}
                labelledBy="pattern-group-label"
              />
            </div>
          </div>
        </div>
      ) : null}

      <div className="mt-5 border-t border-outline pt-5">{content}</div>
    </section>
  );
}
