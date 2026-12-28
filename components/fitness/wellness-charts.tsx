"use client";

import { useMemo } from "react";
import { useReducedMotion } from "motion/react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ChartTooltipCard,
  type ChartTooltipItem,
} from "@/components/fitness/chart-tooltip";
import {
  formatDayMonth,
  formatDayShort,
  formatMonthShortYear,
} from "@/lib/calendar-format";
import type { DateKey } from "@/lib/date-keys";
import { utcMsToDateKey } from "@/lib/date-keys";
import type { UnitSystem } from "@/lib/units";
import {
  formatWellnessDeltaPct,
  formatWellnessValue,
  getWellnessMetric,
  type WellnessBalancePoint,
  type WellnessMetricSeries,
} from "@/lib/wellness";

function dateTickFormatter(
  rangeStartMs: number,
  rangeEndMs: number,
): (value: number) => string {
  const multiYear = rangeEndMs - rangeStartMs > 366 * 86_400_000;
  return (value: number) => {
    const key = utcMsToDateKey(value);
    return multiYear ? formatMonthShortYear(key) : formatDayMonth(key);
  };
}

/* -------------------------------------------------------------------------- */
/* Balance vs 4-week baseline                                                 */
/* -------------------------------------------------------------------------- */

function BalanceTooltip({
  active,
  payload,
  unitSystem,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: WellnessBalancePoint }>;
  unitSystem: UnitSystem;
}) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <ChartTooltipCard
      title={point.label}
      subtitle="7-day average vs 4-week baseline"
      items={[
        {
          key: "average7",
          label: "7-day average",
          value: formatWellnessValue(point.id, point.average7, unitSystem),
          color: getWellnessMetric(point.id).color,
        },
        {
          key: "baseline28",
          label: "4-week baseline",
          value: formatWellnessValue(point.id, point.baseline28, unitSystem),
        },
        {
          key: "change",
          label: "Change",
          value: formatWellnessDeltaPct(point.changePct),
        },
      ]}
    />
  );
}

/**
 * Each metric's 7-day average as a percent of its own 4-week baseline, on one
 * shared scale. The line at 100% marks the baseline.
 */
export function WellnessBalanceChart({
  points,
  unitSystem,
}: {
  points: readonly WellnessBalancePoint[];
  unitSystem: UnitSystem;
}) {
  const reduceMotion = useReducedMotion();
  const animationActive = !reduceMotion;
  let minRatio = 100;
  let maxRatio = 100;
  for (const point of points) {
    minRatio = Math.min(minRatio, point.ratioPct);
    maxRatio = Math.max(maxRatio, point.ratioPct);
  }
  const minDomain = Math.max(0, Math.floor((minRatio - 4) / 10) * 10);
  const maxDomain = Math.ceil((maxRatio + 4) / 10) * 10;
  const step = maxDomain - minDomain > 70 ? 20 : 10;
  const ticks: number[] = [];
  for (let value = minDomain; value <= maxDomain; value += step) {
    ticks.push(value);
  }
  const height = Math.max(168, points.length * 40 + 44);

  return (
    <div
      className="summary-chart w-full"
      style={{ height }}
      aria-hidden="true"
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={[...points]}
          layout="vertical"
          margin={{ top: 6, right: 18, bottom: 0, left: 4 }}
        >
          <CartesianGrid
            horizontal={false}
            stroke="var(--chart-grid)"
            strokeDasharray="3 6"
          />
          <XAxis
            type="number"
            domain={[minDomain, maxDomain]}
            ticks={ticks}
            tickFormatter={(value: number) => `${value}%`}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
          />
          <YAxis
            type="category"
            dataKey="label"
            width={88}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
          />
          <ReferenceLine
            x={100}
            stroke="var(--outline-strong)"
            strokeDasharray="3 4"
          />
          <Tooltip
            cursor={{ fill: "var(--chart-highlight)" }}
            content={<BalanceTooltip unitSystem={unitSystem} />}
            wrapperStyle={{ outline: "none" }}
            isAnimationActive={false}
          />
          <Bar
            dataKey="ratioPct"
            name="7-day average vs 4-week baseline"
            maxBarSize={16}
            radius={[0, 4, 4, 0]}
            isAnimationActive={animationActive}
            animationDuration={450}
            animationEasing="ease-out"
          >
            {points.map((point) => (
              <Cell
                key={point.id}
                fill={getWellnessMetric(point.id).color}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* HRV and resting heart rate together                                        */
/* -------------------------------------------------------------------------- */

type RecoverySignalRow = {
  date: DateKey;
  timeMs: number;
  hrv: number | null;
  rhr: number | null;
};

function RecoverySignalsTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: RecoverySignalRow }>;
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  const items: ChartTooltipItem[] = [
    {
      key: "hrv",
      label: "HRV",
      value: row.hrv === null ? "—" : `${Math.round(row.hrv)} ms`,
      color: "var(--chart-ctl)",
    },
    {
      key: "rhr",
      label: "Resting HR",
      value: row.rhr === null ? "—" : `${Math.round(row.rhr)} bpm`,
      color: "var(--chart-atl)",
    },
  ];
  return (
    <ChartTooltipCard
      title={formatDayShort(row.date, true)}
      subtitle="7-day rolling averages"
      items={items}
    />
  );
}

/**
 * HRV and resting heart rate on two axes: the classic pair for reading
 * recovery. Both lines are 7-day rolling averages.
 */
export function RecoverySignalsChart({
  hrv,
  restingHeartRate,
  rangeStartMs,
  rangeEndMs,
}: {
  hrv: WellnessMetricSeries;
  restingHeartRate: WellnessMetricSeries;
  rangeStartMs: number;
  rangeEndMs: number;
}) {
  const reduceMotion = useReducedMotion();
  const animationActive = !reduceMotion;
  const rows = useMemo<RecoverySignalRow[]>(() => {
    const byDate = new Map<DateKey, RecoverySignalRow>();
    for (const point of hrv.points) {
      if (point.rolling === null) continue;
      byDate.set(point.date, {
        date: point.date,
        timeMs: point.timeMs,
        hrv: point.rolling,
        rhr: null,
      });
    }
    for (const point of restingHeartRate.points) {
      if (point.rolling === null) continue;
      const existing = byDate.get(point.date);
      byDate.set(point.date, {
        date: point.date,
        timeMs: point.timeMs,
        hrv: existing?.hrv ?? null,
        rhr: point.rolling,
      });
    }
    return [...byDate.values()].sort((a, b) => a.timeMs - b.timeMs);
  }, [hrv.points, restingHeartRate.points]);

  if (rows.length < 2) return null;
  const hasHrv = rows.some((row) => row.hrv !== null);
  const hasRhr = rows.some((row) => row.rhr !== null);
  const showDots = rows.length <= 31;
  const domainStart =
    rangeStartMs === rangeEndMs ? rangeStartMs - 86_400_000 : rangeStartMs;
  const tickFormatter = dateTickFormatter(rangeStartMs, rangeEndMs);

  return (
    <div className="summary-chart h-[220px] w-full" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={rows}
          margin={{ top: 10, right: hasRhr ? -12 : 4, bottom: 0, left: hasHrv ? -14 : 0 }}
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
            domain={[domainStart, rangeEndMs]}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
            tickFormatter={tickFormatter}
            minTickGap={28}
            tickMargin={6}
          />
          {hasHrv ? (
            <YAxis
              yAxisId="hrv"
              width={34}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
              tickFormatter={(value: number) => String(Math.round(value))}
              domain={[
                (dataMin: number) => Math.max(0, Math.floor(dataMin * 0.94)),
                (dataMax: number) => Math.ceil(dataMax * 1.06),
              ]}
            />
          ) : null}
          {hasRhr ? (
            <YAxis
              yAxisId="rhr"
              orientation="right"
              width={34}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
              tickFormatter={(value: number) => String(Math.round(value))}
              domain={[
                (dataMin: number) => Math.max(0, Math.floor(dataMin * 0.96)),
                (dataMax: number) => Math.ceil(dataMax * 1.04),
              ]}
            />
          ) : null}
          <Tooltip
            cursor={{
              stroke: "var(--chart-cursor)",
              strokeDasharray: "3 3",
              strokeWidth: 1,
            }}
            content={<RecoverySignalsTooltip />}
            wrapperStyle={{ outline: "none" }}
            isAnimationActive={false}
          />
          {hasHrv ? (
            <Line
              yAxisId="hrv"
              type="monotone"
              dataKey="hrv"
              name="HRV"
              stroke="var(--chart-ctl)"
              strokeWidth={2.25}
              dot={
                showDots
                  ? { r: 2, fill: "var(--chart-ctl)", strokeWidth: 0 }
                  : false
              }
              activeDot={{ r: 3.5, strokeWidth: 0 }}
              connectNulls
              isAnimationActive={animationActive}
              animationDuration={450}
              animationEasing="ease-out"
            />
          ) : null}
          {hasRhr ? (
            <Line
              yAxisId="rhr"
              type="monotone"
              dataKey="rhr"
              name="Resting HR"
              stroke="var(--chart-atl)"
              strokeWidth={2.25}
              dot={
                showDots
                  ? { r: 2, fill: "var(--chart-atl)", strokeWidth: 0 }
                  : false
              }
              activeDot={{ r: 3.5, strokeWidth: 0 }}
              connectNulls
              isAnimationActive={animationActive}
              animationDuration={450}
              animationEasing="ease-out"
            />
          ) : null}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Sleep duration and sleep score together                                    */
/* -------------------------------------------------------------------------- */

type SleepRow = {
  date: DateKey;
  timeMs: number;
  hours: number | null;
  score: number | null;
};

function SleepTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: SleepRow }>;
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  const items: ChartTooltipItem[] = [
    {
      key: "hours",
      label: "Sleep duration",
      value:
        row.hours === null
          ? "—"
          : formatWellnessValue("sleep", row.hours, "metric"),
      color: "var(--chart-tsb)",
    },
    {
      key: "score",
      label: "Sleep score",
      value:
        row.score === null
          ? "—"
          : formatWellnessValue("sleepScore", row.score, "metric"),
      color: "var(--chart-sleep-score)",
    },
  ];
  return (
    <ChartTooltipCard
      title={formatDayShort(row.date, true)}
      subtitle="7-day rolling averages"
      items={items}
    />
  );
}

/** Sleep duration bars with the sleep score line on a second axis. */
export function SleepQualityChart({
  sleep,
  sleepScore,
  rangeStartMs,
  rangeEndMs,
}: {
  sleep: WellnessMetricSeries;
  sleepScore: WellnessMetricSeries;
  rangeStartMs: number;
  rangeEndMs: number;
}) {
  const reduceMotion = useReducedMotion();
  const animationActive = !reduceMotion;
  const rows = useMemo<SleepRow[]>(() => {
    const byDate = new Map<DateKey, SleepRow>();
    for (const point of sleep.points) {
      if (point.rolling === null) continue;
      byDate.set(point.date, {
        date: point.date,
        timeMs: point.timeMs,
        hours: point.rolling,
        score: null,
      });
    }
    for (const point of sleepScore.points) {
      if (point.rolling === null) continue;
      const existing = byDate.get(point.date);
      byDate.set(point.date, {
        date: point.date,
        timeMs: point.timeMs,
        hours: existing?.hours ?? null,
        score: point.rolling,
      });
    }
    return [...byDate.values()].sort((a, b) => a.timeMs - b.timeMs);
  }, [sleep.points, sleepScore.points]);

  if (rows.length < 2) return null;
  const hasHours = rows.some((row) => row.hours !== null);
  const hasScore = rows.some((row) => row.score !== null);
  const domainStart =
    rangeStartMs === rangeEndMs ? rangeStartMs - 86_400_000 : rangeStartMs;
  const tickFormatter = dateTickFormatter(rangeStartMs, rangeEndMs);

  return (
    <div className="summary-chart h-[220px] w-full" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          data={rows}
          margin={{ top: 10, right: hasScore ? -12 : 4, bottom: 0, left: hasHours ? -16 : 0 }}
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
            domain={[domainStart, rangeEndMs]}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
            tickFormatter={tickFormatter}
            minTickGap={28}
            tickMargin={6}
          />
          {hasHours ? (
            <YAxis
              yAxisId="hours"
              width={32}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
              tickFormatter={(value: number) => `${Math.round(value)}h`}
              domain={[
                0,
                (dataMax: number) => Math.max(9, Math.ceil(dataMax + 1)),
              ]}
              allowDecimals={false}
            />
          ) : null}
          {hasScore ? (
            <YAxis
              yAxisId="score"
              orientation="right"
              width={30}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
              tickFormatter={(value: number) => String(Math.round(value))}
              domain={[0, 100]}
              ticks={[0, 50, 100]}
            />
          ) : null}
          <Tooltip
            cursor={{
              stroke: "var(--chart-cursor)",
              strokeDasharray: "3 3",
              strokeWidth: 1,
            }}
            content={<SleepTooltip />}
            wrapperStyle={{ outline: "none" }}
            isAnimationActive={false}
          />
          {hasHours ? (
            <Bar
              yAxisId="hours"
              dataKey="hours"
              name="Sleep duration"
              fill="var(--chart-tsb)"
              fillOpacity={0.4}
              maxBarSize={14}
              radius={[3, 3, 0, 0]}
              isAnimationActive={animationActive}
              animationDuration={450}
              animationEasing="ease-out"
            />
          ) : null}
          {hasScore ? (
            <Line
              yAxisId="score"
              type="monotone"
              dataKey="score"
              name="Sleep score"
              stroke="var(--chart-sleep-score)"
              strokeWidth={2.25}
              dot={false}
              activeDot={{ r: 3.5, strokeWidth: 0 }}
              connectNulls
              isAnimationActive={animationActive}
              animationDuration={450}
              animationEasing="ease-out"
            />
          ) : null}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
