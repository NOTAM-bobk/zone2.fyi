"use client";

import { useMemo } from "react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartTooltipCard } from "@/components/fitness/chart-tooltip";
import type { RouteMonthSummary } from "@/lib/route-compare";
import { formatPace, type UnitSystem } from "@/lib/units";

type ChartRow = {
  month: string;
  label: string;
  efforts: number;
  pace: number | null;
  heartRate: number | null;
};

function RouteChartTooltip({
  active,
  payload,
  unitSystem,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: ChartRow }>;
  unitSystem: UnitSystem;
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  const items = [];
  if (row.pace !== null) {
    items.push({
      key: "pace",
      label: "Average pace",
      value: formatPace(row.pace, unitSystem),
      color: "var(--chart-pace)",
    });
  }
  if (row.heartRate !== null) {
    items.push({
      key: "hr",
      label: "Average heart rate",
      value: `${Math.round(row.heartRate)} bpm`,
      color: "var(--chart-hr)",
    });
  }
  return (
    <ChartTooltipCard
      title={row.label}
      subtitle={`${row.efforts} ${row.efforts === 1 ? "effort" : "efforts"}`}
      items={items}
    />
  );
}

/**
 * Month-by-month route chart: average pace on the left axis (faster is up)
 * and average heart rate on the right axis. One row per month with efforts.
 */
export function RouteMonthChart({
  months,
  unitSystem,
}: {
  months: readonly RouteMonthSummary[];
  unitSystem: UnitSystem;
}) {
  const rows = useMemo<ChartRow[]>(
    () =>
      months.map((month) => ({
        month: month.month,
        label: month.label,
        efforts: month.effortCount,
        pace: month.averagePaceSecondsPerKm,
        heartRate: month.averageHeartRate,
      })),
    [months],
  );
  const multiYear =
    new Set(months.map((month) => month.month.slice(0, 4))).size > 1;
  const tickLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const month of months) {
      map.set(
        month.month,
        multiYear
          ? `${month.shortLabel} ${month.month.slice(2, 4)}`
          : month.shortLabel,
      );
    }
    return map;
  }, [months, multiYear]);

  return (
    <div className="min-w-0">
      <ul className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        <li className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2 rounded-full bg-[var(--chart-pace)]"
          />
          Average pace (faster is up)
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-0.5 w-3 rounded-full bg-[var(--chart-hr)]"
          />
          Average heart rate
        </li>
      </ul>
      <div className="summary-chart h-64 w-full min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={rows}
            margin={{ top: 8, right: 0, bottom: 0, left: -8 }}
            accessibilityLayer
            aria-label="Average pace and heart rate by month"
          >
            <CartesianGrid
              vertical={false}
              stroke="var(--chart-grid)"
              strokeDasharray="3 6"
            />
            <XAxis
              dataKey="month"
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
              tickFormatter={(value: string) => tickLabels.get(value) ?? value}
              tickMargin={8}
              minTickGap={8}
            />
            <YAxis
              yAxisId="pace"
              reversed
              width={52}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
              domain={["auto", "auto"]}
              tickFormatter={(value: number) => formatPace(value, unitSystem)}
            />
            <YAxis
              yAxisId="hr"
              orientation="right"
              width={34}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
              domain={["auto", "auto"]}
              tickFormatter={(value: number) => `${Math.round(value)}`}
            />
            <Tooltip
              cursor={{
                stroke: "var(--chart-cursor)",
                strokeDasharray: "3 3",
                strokeWidth: 1,
              }}
              content={<RouteChartTooltip unitSystem={unitSystem} />}
              wrapperStyle={{ outline: "none" }}
              isAnimationActive={false}
            />
            <Line
              yAxisId="pace"
              type="monotone"
              dataKey="pace"
              name="Average pace"
              stroke="var(--chart-pace)"
              strokeWidth={2}
              dot={{ r: 3, strokeWidth: 0, fill: "var(--chart-pace)" }}
              activeDot={{ r: 4, strokeWidth: 0 }}
              connectNulls
              isAnimationActive={false}
            />
            <Line
              yAxisId="hr"
              type="monotone"
              dataKey="heartRate"
              name="Average heart rate"
              stroke="var(--chart-hr)"
              strokeWidth={2}
              strokeDasharray="4 4"
              dot={{ r: 2.5, strokeWidth: 0, fill: "var(--chart-hr)" }}
              activeDot={{ r: 4, strokeWidth: 0 }}
              connectNulls
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
