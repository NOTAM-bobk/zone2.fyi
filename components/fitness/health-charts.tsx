"use client";

import { useReducedMotion } from "motion/react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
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
import { utcMsToDateKey } from "@/lib/date-keys";
import {
  HEALTH_GRADE_BANDS,
  type HealthContribution,
  type HealthDimensionId,
  type HealthHistory,
} from "@/lib/health";

const BAND_OPACITY: Record<string, number> = {
  A: 0.15,
  B: 0.08,
  C: 0.05,
  D: 0.055,
  F: 0.08,
};

function bandFill(tone: string): string {
  if (tone === "strong") return "var(--chart-form-positive)";
  if (tone === "watch") return "var(--chart-form-negative)";
  return "var(--chart-daily)";
}

function signalStatusLabel(score: number | null): string {
  if (score === null) return "No reading";
  if (score >= 80) return "Strong";
  if (score >= 60) return "Steady";
  return "Watch";
}

type SignalRow = {
  date: string;
  timeMs: number;
  value: number | null;
  overall: number;
};

function SignalTrendTooltip({
  active,
  payload,
  signalLabel,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: SignalRow }>;
  signalLabel: string;
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  const items: ChartTooltipItem[] = [
    {
      key: "signal",
      label: `${signalLabel} score`,
      value: row.value === null ? "—" : `${row.value} / 100`,
      color: "var(--data)",
    },
    {
      key: "overall",
      label: "Overall score",
      value: `${row.overall} / 100`,
      color: "var(--chart-ctl)",
    },
  ];
  return (
    <ChartTooltipCard
      title={formatDayShort(row.date, true)}
      subtitle={`${signalLabel} · ${signalStatusLabel(row.value)}`}
      items={items}
    />
  );
}

/**
 * One health signal's 0–100 score for each day in the range, drawn over the
 * same grade bands as the overall health history.
 */
export function HealthSignalTrendChart({
  history,
  signalId,
  signalLabel,
  rangeStartMs,
  rangeEndMs,
}: {
  history: HealthHistory;
  signalId: HealthDimensionId;
  signalLabel: string;
  rangeStartMs: number;
  rangeEndMs: number;
}) {
  const reduceMotion = useReducedMotion();
  const animationActive = !reduceMotion;
  const rows: SignalRow[] = history.points.map((point) => ({
    date: point.date,
    timeMs: point.timeMs,
    value: point.signals[signalId],
    overall: point.score,
  }));
  if (rows.length === 0) return null;
  if (!rows.some((row) => row.value !== null)) {
    return (
      <p className="mt-4 rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-4 text-sm leading-relaxed text-muted">
        No {signalLabel} scores in this range yet. Sync a few readings or
        choose a longer range.
      </p>
    );
  }

  const multiYear = rangeEndMs - rangeStartMs > 366 * 86_400_000;
  const showDots = rows.length <= 31;
  const domainStart =
    rangeStartMs === rangeEndMs ? rangeStartMs - 86_400_000 : rangeStartMs;
  const tickFormatter = (value: number) => {
    const key = utcMsToDateKey(value);
    return multiYear ? formatMonthShortYear(key) : formatDayMonth(key);
  };

  return (
    <div className="summary-chart h-[250px] w-full sm:h-[270px]" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={rows}
          margin={{ top: 12, right: 6, bottom: 0, left: -10 }}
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
            tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
            tickFormatter={tickFormatter}
            minTickGap={28}
            tickMargin={8}
          />
          <YAxis
            width={32}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
            tickFormatter={(value: number) => String(Math.round(value))}
            domain={[0, 100]}
            ticks={[0, 25, 50, 75, 100]}
          />
          {HEALTH_GRADE_BANDS.map((band) => (
            <ReferenceArea
              key={band.letter}
              y1={band.min}
              y2={band.max}
              fill={bandFill(band.tone)}
              fillOpacity={BAND_OPACITY[band.letter] ?? 0.06}
              stroke="none"
              ifOverflow="hidden"
            />
          ))}
          <Tooltip
            cursor={{
              stroke: "var(--chart-cursor)",
              strokeDasharray: "3 3",
              strokeWidth: 1,
            }}
            content={<SignalTrendTooltip signalLabel={signalLabel} />}
            wrapperStyle={{ outline: "none" }}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="value"
            name={`${signalLabel} score`}
            stroke="var(--data)"
            strokeWidth={2.25}
            dot={
              showDots
                ? { r: 2.2, fill: "var(--data)", strokeWidth: 0 }
                : false
            }
            activeDot={{ r: 3.5, strokeWidth: 0 }}
            connectNulls={false}
            isAnimationActive={animationActive}
            animationDuration={450}
            animationEasing="ease-out"
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function ContributionTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: HealthContribution }>;
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <ChartTooltipCard
      title={row.label}
      subtitle={`Signal score ${row.score} / 100`}
      items={[
        {
          key: "points",
          label: "Points added",
          value: `${row.points.toFixed(1)} of ${row.maxPoints.toFixed(1)}`,
          color: "var(--data)",
        },
        {
          key: "weight",
          label: "Weight",
          value: `${Math.round(row.weightShare)}%`,
        },
      ]}
    />
  );
}

/**
 * Horizontal bars showing how many points each signal adds to the overall
 * score. The lighter track behind each bar is the most that signal can add.
 */
export function HealthContributionsChart({
  contributions,
}: {
  contributions: readonly HealthContribution[];
}) {
  const reduceMotion = useReducedMotion();
  const animationActive = !reduceMotion;
  if (contributions.length === 0) return null;
  let maxPoints = 0;
  for (const item of contributions) {
    if (item.maxPoints > maxPoints) maxPoints = item.maxPoints;
  }
  const domainMax = Math.max(10, Math.ceil(maxPoints / 5) * 5);
  const height = Math.max(140, contributions.length * 40 + 36);

  return (
    <div className="summary-chart w-full" style={{ height }} aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={[...contributions]}
          layout="vertical"
          margin={{ top: 4, right: 16, bottom: 0, left: 4 }}
        >
          <CartesianGrid
            horizontal={false}
            stroke="var(--chart-grid)"
            strokeDasharray="3 6"
          />
          <XAxis
            type="number"
            domain={[0, domainMax]}
            tickFormatter={(value: number) => String(Math.round(value))}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
            tickCount={4}
          />
          <YAxis
            type="category"
            dataKey="label"
            width={78}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
          />
          <Tooltip
            cursor={{ fill: "var(--chart-highlight)" }}
            content={<ContributionTooltip />}
            wrapperStyle={{ outline: "none" }}
            isAnimationActive={false}
          />
          <Bar
            dataKey="points"
            name="Points added"
            fill="var(--data)"
            radius={[0, 4, 4, 0]}
            maxBarSize={14}
            background={{ fill: "var(--surface-container)", radius: 4 }}
            isAnimationActive={animationActive}
            animationDuration={450}
            animationEasing="ease-out"
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
