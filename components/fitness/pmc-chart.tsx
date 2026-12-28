"use client";

import { useReducedMotion } from "motion/react";
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceArea,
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
import {
  dateKeyToUtcMs,
  utcMsToDateKey,
  type DateKey,
} from "@/lib/date-keys";
import {
  buildPmcChartRows,
  describeForm,
  describeRampRate,
  formatSigned,
  shouldDrawPmcFormBars,
  type PmcChartRow,
  type PmcPoint,
  type PmcProjection,
} from "@/lib/fitness";

const loadFormat = new Intl.NumberFormat("en-US");

type PmcTooltipProps = {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: PmcChartRow }>;
};

function PmcTooltip({ active, payload }: PmcTooltipProps) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  const ctl = row.projected ? row.projectedCtl : row.ctl;
  const atl = row.projected ? row.projectedAtl : row.atl;
  const form = row.projected ? row.projectedForm : row.form;
  const formState = describeForm(form);
  const subtitle = [
    row.projected ? "Projected" : null,
    formState ? `Form: ${formState.label}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const items: ChartTooltipItem[] = [
    {
      key: "ctl",
      label: "Fitness (CTL)",
      value: ctl === null ? "—" : ctl.toFixed(1),
      color: "var(--chart-ctl)",
    },
    {
      key: "atl",
      label: "Fatigue (ATL)",
      value: atl === null ? "—" : atl.toFixed(1),
      color: "var(--chart-atl)",
    },
    {
      key: "form",
      label: "Form (TSB)",
      value: form === null ? "—" : formatSigned(form),
      color:
        form !== null && form < 0
          ? "var(--chart-form-negative)"
          : "var(--chart-form-positive)",
    },
  ];
  const ramp = row.projected ? row.projectedRampRate : row.rampRate;
  if (ramp !== null) {
    items.push({
      key: "ramp",
      label: "Ramp rate (7d)",
      value: formatSigned(ramp),
      color: "var(--chart-ctl)",
    });
  }
  const footer = row.projected
    ? row.plannedLoad !== null && row.plannedLoad > 0
      ? `Planned load ${loadFormat.format(Math.round(row.plannedLoad))}`
      : "Rest day in the plan"
    : undefined;
  return (
    <ChartTooltipCard
      title={formatDayShort(row.date, true)}
      subtitle={subtitle || "Form = fitness − fatigue"}
      items={items}
      footer={footer}
    />
  );
}

function PmcRampTooltip({ active, payload }: PmcTooltipProps) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  const ramp = row.projected ? row.projectedRampRate : row.rampRate;
  const state = describeRampRate(ramp);
  const subtitle = [
    row.projected ? "Projected" : null,
    state ? `Ramp: ${state.label}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <ChartTooltipCard
      title={formatDayShort(row.date, true)}
      subtitle={subtitle || "7-day change in fitness"}
      items={[
        {
          key: "ramp",
          label: "Ramp rate (7d)",
          value: ramp === null ? "—" : formatSigned(ramp),
          color: "var(--chart-ctl)",
        },
      ]}
    />
  );
}

export function PmcChart({
  points,
  rangeStartMs,
  todayMs,
  projection = null,
  race = null,
  rampChart = false,
}: {
  points: readonly PmcPoint[];
  rangeStartMs: number;
  todayMs: number;
  /** Optional planned-load projection drawn from today onward. */
  projection?: PmcProjection | null;
  /** Target race drawn as a marker on the projection timeline. */
  race?: { date: DateKey; name: string } | null;
  /** Show the ramp-rate strip under the main chart. */
  rampChart?: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const animationActive = !reduceMotion;
  const rows = buildPmcChartRows(points, projection);
  const projectedPoints = projection?.points ?? [];
  const lastProjected = projectedPoints[projectedPoints.length - 1];
  const endMs = lastProjected ? lastProjected.timeMs : todayMs;
  const hasProjection = projectedPoints.length > 0;
  const formBars = shouldDrawPmcFormBars(points.length);
  const showLineDots = rows.length < 3;
  const barSize = Math.max(
    1.5,
    Math.min(4.5, 520 / Math.max(points.length, 1)),
  );
  const multiYear = endMs - rangeStartMs > 366 * 86_400_000;
  const domainStart =
    rangeStartMs === todayMs && endMs === todayMs
      ? rangeStartMs - 86_400_000
      : rangeStartMs;
  const tickFormatter = (value: number) => {
    const key = utcMsToDateKey(value);
    return multiYear ? formatMonthShortYear(key) : formatDayMonth(key);
  };
  const raceMs = race ? dateKeyToUtcMs(race.date) : null;
  const showRaceLine = raceMs !== null && raceMs > todayMs;
  // Leave a small gap after the race so its marker sits inside the plot.
  const axisEndMs =
    showRaceLine && hasProjection ? endMs + 2 * 86_400_000 : endMs;

  return (
    <div>
      <div className="summary-chart h-[300px] w-full sm:h-[320px]">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={rows}
            margin={{ top: 12, right: 0, bottom: 0, left: -8 }}
            accessibilityLayer
          >
            <CartesianGrid
              vertical={false}
              stroke="var(--chart-grid)"
              strokeDasharray="3 6"
            />
            {hasProjection ? (
              <ReferenceArea
                x1={todayMs}
                x2={endMs}
                yAxisId="load"
                fill="var(--chart-projection)"
                stroke="none"
                ifOverflow="visible"
              />
            ) : null}
            <XAxis
              dataKey="timeMs"
              type="number"
              scale="time"
              domain={[domainStart, axisEndMs]}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
              tickFormatter={tickFormatter}
              minTickGap={28}
              tickMargin={8}
            />
            <YAxis
              yAxisId="load"
              width={34}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
              tickFormatter={(value: number) => String(Math.round(value))}
              domain={[
                0,
                (dataMax: number) => Math.max(10, Math.ceil(dataMax * 1.1)),
              ]}
              allowDecimals={false}
            />
            <YAxis
              yAxisId="form"
              orientation="right"
              width={34}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
              tickFormatter={(value: number) => formatSigned(value, 0)}
              domain={[
                (dataMin: number) => Math.min(-10, Math.floor(dataMin * 1.15)),
                (dataMax: number) => Math.max(10, Math.ceil(dataMax * 1.15)),
              ]}
              allowDecimals={false}
            />
            <ReferenceLine
              yAxisId="form"
              y={0}
              stroke="var(--outline-strong)"
              strokeDasharray="2 4"
            />
            <ReferenceLine
              x={todayMs}
              yAxisId="load"
              ifOverflow="visible"
              stroke="var(--primary)"
              strokeDasharray="4 4"
              label={{
                value: "Today",
                position: "insideTopRight",
                fill: "var(--chart-axis)",
                fontSize: 10,
              }}
            />
            {showRaceLine && raceMs !== null ? (
              <ReferenceLine
                x={raceMs}
                yAxisId="load"
                stroke="var(--chart-ctl)"
                strokeDasharray="4 4"
              />
            ) : null}
            <Tooltip
              cursor={{
                stroke: "var(--chart-cursor)",
                strokeDasharray: "3 3",
                strokeWidth: 1,
              }}
              content={<PmcTooltip />}
              wrapperStyle={{ outline: "none" }}
              isAnimationActive={false}
            />
            {formBars ? (
              <Bar
                yAxisId="form"
                dataKey="form"
                name="Form (TSB)"
                barSize={barSize}
                isAnimationActive={animationActive}
                animationDuration={450}
                animationEasing="ease-out"
              >
                {rows.map((row) => (
                  <Cell
                    key={row.date}
                    fill={
                      (row.form ?? 0) >= 0
                        ? "var(--chart-form-positive)"
                        : "var(--chart-form-negative)"
                    }
                    fillOpacity={0.32}
                  />
                ))}
              </Bar>
            ) : (
              <Line
                yAxisId="form"
                type="monotone"
                dataKey="form"
                name="Form (TSB)"
                stroke="var(--chart-tsb)"
                strokeWidth={1.75}
                strokeDasharray="4 3"
                dot={false}
                activeDot={{ r: 3.5, strokeWidth: 0 }}
                connectNulls
                isAnimationActive={animationActive}
                animationDuration={450}
                animationEasing="ease-out"
              />
            )}
            <Line
              yAxisId="load"
              type="monotone"
              dataKey="ctl"
              name="Fitness (CTL)"
              stroke="var(--chart-ctl)"
              strokeWidth={2.25}
              dot={
                showLineDots
                  ? { r: 2.5, strokeWidth: 0, fill: "var(--chart-ctl)" }
                  : false
              }
              activeDot={{ r: 3.5, strokeWidth: 0 }}
              connectNulls
              isAnimationActive={animationActive}
              animationDuration={450}
              animationEasing="ease-out"
            />
            <Line
              yAxisId="load"
              type="monotone"
              dataKey="atl"
              name="Fatigue (ATL)"
              stroke="var(--chart-atl)"
              strokeWidth={2}
              dot={
                showLineDots
                  ? { r: 2.5, strokeWidth: 0, fill: "var(--chart-atl)" }
                  : false
              }
              activeDot={{ r: 3.5, strokeWidth: 0 }}
              connectNulls
              isAnimationActive={animationActive}
              animationDuration={450}
              animationEasing="ease-out"
            />
            {hasProjection ? (
              <>
                <Line
                  yAxisId="load"
                  type="monotone"
                  dataKey="projectedCtl"
                  name="Projected fitness (CTL)"
                  stroke="var(--chart-ctl)"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  dot={false}
                  activeDot={{ r: 3.5, strokeWidth: 0 }}
                  connectNulls
                  isAnimationActive={animationActive}
                  animationDuration={450}
                  animationEasing="ease-out"
                />
                <Line
                  yAxisId="load"
                  type="monotone"
                  dataKey="projectedAtl"
                  name="Projected fatigue (ATL)"
                  stroke="var(--chart-atl)"
                  strokeWidth={1.75}
                  strokeDasharray="5 4"
                  dot={false}
                  activeDot={{ r: 3.5, strokeWidth: 0 }}
                  connectNulls
                  isAnimationActive={animationActive}
                  animationDuration={450}
                  animationEasing="ease-out"
                />
                <Line
                  yAxisId="form"
                  type="monotone"
                  dataKey="projectedForm"
                  name="Projected form (TSB)"
                  stroke="var(--chart-tsb)"
                  strokeWidth={1.75}
                  strokeDasharray="5 4"
                  dot={false}
                  activeDot={{ r: 3.5, strokeWidth: 0 }}
                  connectNulls
                  isAnimationActive={animationActive}
                  animationDuration={450}
                  animationEasing="ease-out"
                />
              </>
            ) : null}
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {rampChart ? (
        <div className="mt-5 border-t border-outline pt-3.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <p className="text-xs font-medium text-on-surface">Ramp rate</p>
            <p className="text-[0.68rem] text-muted">
              Weekly change in fitness (CTL)
            </p>
          </div>
          <div className="summary-chart mt-1 h-[112px] w-full sm:h-[120px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={rows}
                margin={{ top: 8, right: 0, bottom: 0, left: -8 }}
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
                  domain={[domainStart, axisEndMs]}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                  tickFormatter={tickFormatter}
                  minTickGap={40}
                  tickMargin={6}
                />
                <YAxis
                  width={34}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                  tickFormatter={(value: number) => formatSigned(value, 0)}
                  tickCount={3}
                  domain={[
                    (dataMin: number) =>
                      dataMin >= 0 ? -1 : Math.floor(dataMin * 1.15),
                    (dataMax: number) =>
                      dataMax <= 0 ? 1 : Math.ceil(dataMax * 1.15),
                  ]}
                  allowDecimals
                />
                <ReferenceLine
                  y={0}
                  stroke="var(--outline-strong)"
                  strokeDasharray="2 4"
                />
                {hasProjection ? (
                  <ReferenceArea
                    x1={todayMs}
                    x2={endMs}
                    fill="var(--chart-projection)"
                    stroke="none"
                    ifOverflow="visible"
                  />
                ) : null}
                <Tooltip
                  cursor={{
                    stroke: "var(--chart-cursor)",
                    strokeDasharray: "3 3",
                    strokeWidth: 1,
                  }}
                  content={<PmcRampTooltip />}
                  wrapperStyle={{ outline: "none" }}
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="rampRate"
                  name="Ramp rate"
                  stroke="var(--chart-ctl)"
                  strokeWidth={1.75}
                  fill="var(--chart-ctl)"
                  fillOpacity={0.12}
                  dot={false}
                  activeDot={{ r: 3, strokeWidth: 0 }}
                  connectNulls
                  isAnimationActive={animationActive}
                  animationDuration={450}
                  animationEasing="ease-out"
                />
                {hasProjection ? (
                  <Area
                    type="monotone"
                    dataKey="projectedRampRate"
                    name="Projected ramp rate"
                    stroke="var(--chart-ctl)"
                    strokeWidth={1.75}
                    strokeDasharray="5 4"
                    fill="var(--chart-ctl)"
                    fillOpacity={0.06}
                    dot={false}
                    activeDot={{ r: 3, strokeWidth: 0 }}
                    connectNulls
                    isAnimationActive={animationActive}
                    animationDuration={450}
                    animationEasing="ease-out"
                  />
                ) : null}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      ) : null}
    </div>
  );
}
