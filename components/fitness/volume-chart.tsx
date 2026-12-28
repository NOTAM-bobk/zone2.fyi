"use client";

import { useReducedMotion } from "motion/react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ChartTooltipCard,
  type ChartTooltipItem,
} from "@/components/fitness/chart-tooltip";
import { formatDayMonth, formatMonthShortYear } from "@/lib/calendar-format";
import type { DateKey } from "@/lib/date-keys";
import {
  buildVolumeTrend,
  formatVolumeAxisTick,
  formatVolumeValue,
  toVolumeChartRows,
  type VolumeChartRow,
  type VolumeMetric,
  type VolumeSeries,
  type WeeklyLoadTarget,
} from "@/lib/fitness";
import { SPORT_GROUPS, type SportGroupId } from "@/lib/sports";
import type { UnitSystem } from "@/lib/units";

export const SPORT_COLOR_VAR: Record<SportGroupId, string> = {
  run: "var(--sport-run)",
  ride: "var(--sport-ride)",
  swim: "var(--sport-swim)",
  strength: "var(--sport-strength)",
  walk: "var(--sport-walk)",
  other: "var(--sport-other)",
};

type VolumeTargetRow = VolumeChartRow & {
  target: number | null;
  rolling: number | null;
};

type VolumeTooltipProps = {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: VolumeTargetRow }>;
  metric: VolumeMetric;
  unitSystem: UnitSystem;
  groups: readonly SportGroupId[];
  rollingLabel: string;
};

function VolumeTooltip({
  active,
  payload,
  metric,
  unitSystem,
  groups,
  rollingLabel,
}: VolumeTooltipProps) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  const items = groups
    .filter((group) => (row[group] ?? 0) > 0)
    .map((group) => ({
      key: group,
      label: SPORT_GROUPS[group].label,
      value: formatVolumeValue(metric, row[group] ?? 0, unitSystem),
      color: SPORT_COLOR_VAR[group],
    }));
  const detailItems: ChartTooltipItem[] = [...items];
  if (row.rolling !== null) {
    detailItems.push({
      key: "rolling",
      label: rollingLabel,
      value: formatVolumeValue(metric, row.rolling, unitSystem),
      color: "var(--chart-tsb)",
    });
  }
  const target =
    row.target !== null && metric === "load"
      ? ` · Planned ${formatVolumeValue("load", row.target, unitSystem)}`
      : "";
  return (
    <ChartTooltipCard
      title={row.fullLabel}
      items={
        detailItems.length > 0
          ? detailItems
          : [{ key: "none", label: "No sessions", value: "—" }]
      }
      footer={`Total ${formatVolumeValue(metric, row.total, unitSystem)}${target}`}
    />
  );
}

export function VolumeChart({
  series,
  metric,
  unitSystem,
  loadTargets = null,
}: {
  series: VolumeSeries;
  metric: VolumeMetric;
  unitSystem: UnitSystem;
  /** Planned load per week; drawn as a line on weekly load charts. */
  loadTargets?: ReadonlyMap<DateKey, WeeklyLoadTarget> | null;
}) {
  const reduceMotion = useReducedMotion();
  const animationActive = !reduceMotion;
  const trend = buildVolumeTrend(series);
  const rollingLabel = `${trend.rollingWindow}-${
    series.granularity === "week" ? "week" : "month"
  } average`;
  const showTargets =
    metric === "load" && series.granularity === "week" && loadTargets !== null;
  const rows: VolumeTargetRow[] = toVolumeChartRows(series.buckets).map(
    (row, index) => ({
      ...row,
      target: showTargets
        ? (loadTargets?.get(row.key)?.plannedLoad ?? null)
        : null,
      rolling: trend.rolling[index] ?? null,
    }),
  );
  const hasTargets = rows.some((row) => row.target !== null);
  const hasRolling = rows.some((row) => row.rolling !== null);
  const tickFormatter = (value: string) =>
    series.granularity === "week"
      ? formatDayMonth(value)
      : formatMonthShortYear(value);

  return (
    <div className="summary-chart h-[280px] w-full sm:h-[300px]">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          data={rows}
          margin={{ top: 8, right: 0, bottom: 0, left: -10 }}
          accessibilityLayer
        >
          <CartesianGrid
            vertical={false}
            stroke="var(--chart-grid)"
            strokeDasharray="3 6"
          />
          <XAxis
            dataKey="key"
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
            tickFormatter={tickFormatter}
            interval="preserveStartEnd"
            minTickGap={20}
            tickMargin={8}
          />
          <YAxis
            width={42}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
            tickFormatter={(value: number) =>
              formatVolumeAxisTick(metric, value, unitSystem)
            }
            domain={[0, "auto"]}
          />
          <Tooltip
            cursor={{ fill: "var(--chart-highlight)" }}
            content={
              <VolumeTooltip
                metric={metric}
                unitSystem={unitSystem}
                groups={series.groups}
                rollingLabel={rollingLabel}
              />
            }
            wrapperStyle={{ outline: "none" }}
            isAnimationActive={false}
          />
          {series.groups.map((group) => (
            <Bar
              key={group}
              dataKey={group}
              name={SPORT_GROUPS[group].label}
              stackId="sport"
              fill={SPORT_COLOR_VAR[group]}
              maxBarSize={28}
              isAnimationActive={animationActive}
              animationDuration={450}
              animationEasing="ease-out"
            />
          ))}
          {hasRolling ? (
            <Line
              type="monotone"
              dataKey="rolling"
              name={rollingLabel}
              stroke="var(--chart-tsb)"
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 3.5, strokeWidth: 0 }}
              connectNulls
              isAnimationActive={animationActive}
              animationDuration={450}
              animationEasing="ease-out"
            />
          ) : null}
          {hasTargets ? (
            <Line
              type="linear"
              dataKey="target"
              name="Planned load"
              stroke="var(--chart-ctl)"
              strokeWidth={1.75}
              strokeDasharray="4 3"
              dot={{ r: 2.5, strokeWidth: 0, fill: "var(--chart-ctl)" }}
              activeDot={{ r: 3.5, strokeWidth: 0 }}
              connectNulls={false}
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
