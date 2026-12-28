"use client";

import { useMemo } from "react";
import { useReducedMotion } from "motion/react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { RefreshCw } from "lucide-react";
import { ActivityZones } from "@/components/activities/activity-zones";
import {
  ChartTooltipCard,
  type ChartTooltipItem,
} from "@/components/fitness/chart-tooltip";
import {
  FeelLoadContent,
  RecoveryContent,
} from "@/components/fitness/feel-recovery-insights";
import { PmcChart } from "@/components/fitness/pmc-chart";
import { SPORT_COLOR_VAR } from "@/components/fitness/volume-chart";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDayShort } from "@/lib/calendar-format";
import type { DateRange } from "@/lib/calendar";
import { PACE_CURVE_METERS, POWER_CURVE_SECONDS } from "@/lib/curves";
import {
  addDays,
  dateKeyToUtcMs,
  MIN_DATE_KEY,
  type DateKey,
} from "@/lib/date-keys";
import {
  buildFeelLoadSeries,
  buildPlannedActualSeries,
  buildRaceReports,
  buildRecoverySeries,
  type PlannedActualMetric,
  type PlannedActualSeries,
  type RaceReport,
} from "@/lib/dashboard-data";
import {
  aggregateZoneSets,
  buildPmcProjection,
  buildPmcSeries,
  buildVolumeSeries,
  formatSigned,
  getLatestPmc,
  getPmcAnchor,
  PMC_PROJECTION_DEFAULT_DAYS,
  type PmcProjection,
  type VolumeSeries,
} from "@/lib/fitness";
import { powerAtDuration } from "@/lib/power-model";
import { SPORT_GROUPS } from "@/lib/sports";
import {
  formatDistanceShort,
  formatDuration,
  formatDurationShort,
  type UnitSystem,
} from "@/lib/units";
import type {
  ActivitySummary,
  ActivityZoneSummary,
  CalendarEventSummary,
  CurvePoint,
  WellnessDay,
} from "@/lib/intervals/types";

export function ChartMessage({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-3 text-sm leading-relaxed text-muted">
      {children}
    </p>
  );
}

export function ChartLoading({ height = 200 }: { height?: number }) {
  return (
    <div className="w-full" style={{ height }}>
      <Skeleton className="h-full w-full" rounded="xl" />
    </div>
  );
}

export function ChartError({
  onRetry,
  label = "Could not load this chart.",
}: {
  onRetry?: () => void;
  label?: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-3 text-sm text-muted">
      <span>{label}</span>
      {onRetry ? (
        <Button variant="ghost" size="sm" onClick={onRetry}>
          <RefreshCw aria-hidden="true" className="size-3.5" />
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Fitness and form (PMC)                                                     */
/* -------------------------------------------------------------------------- */

function latestPmcValues(
  wellness: readonly WellnessDay[],
  today: DateKey,
): { ctl: number | null; atl: number | null; form: number | null } {
  const latest = getLatestPmc(wellness, today);
  if (!latest) return { ctl: null, atl: null, form: null };
  return { ctl: latest.ctl, atl: latest.atl, form: latest.form };
}

export function FitnessFormChart({
  wellness,
  events,
  range,
  today,
  eventsEnabled,
}: {
  wellness: readonly WellnessDay[];
  events: readonly CalendarEventSummary[];
  range: DateRange;
  today: DateKey;
  eventsEnabled: boolean;
}) {
  const points = useMemo(
    () => buildPmcSeries(wellness, range),
    [range, wellness],
  );
  const projection = useMemo<PmcProjection | null>(() => {
    if (!eventsEnabled) return null;
    return buildPmcProjection({
      anchor: getPmcAnchor(wellness, today),
      wellness,
      events,
      horizonEnd: addDays(today, PMC_PROJECTION_DEFAULT_DAYS),
    });
  }, [events, eventsEnabled, today, wellness]);
  const latest = latestPmcValues(wellness, today);

  if (points.length === 0) {
    return (
      <ChartMessage>
        No fitness, fatigue, or form data in this range. Sync activities and
        wellness to build the chart.
      </ChartMessage>
    );
  }

  const isAllTime = range.from <= MIN_DATE_KEY;
  const rangeStartMs = isAllTime
    ? points[0]!.timeMs
    : dateKeyToUtcMs(range.from);
  const projectedEnd = projection?.points.at(-1);
  const plannedSessions = projection?.sessionsWithLoad ?? 0;

  return (
    <div className="min-w-0">
      <dl className="mb-3 grid grid-cols-3 gap-2">
        <div className="min-w-0 rounded-xl border border-outline bg-surface-muted/40 px-3 py-2.5">
          <dt className="text-xs text-muted">Fitness</dt>
          <dd className="display-number tnum mt-1 text-[1.2rem] leading-none text-on-surface">
            {latest.ctl !== null ? latest.ctl.toFixed(1) : "—"}
          </dd>
        </div>
        <div className="min-w-0 rounded-xl border border-outline bg-surface-muted/40 px-3 py-2.5">
          <dt className="text-xs text-muted">Fatigue</dt>
          <dd className="display-number tnum mt-1 text-[1.2rem] leading-none text-on-surface">
            {latest.atl !== null ? latest.atl.toFixed(1) : "—"}
          </dd>
        </div>
        <div className="min-w-0 rounded-xl border border-outline bg-surface-muted/40 px-3 py-2.5">
          <dt className="text-xs text-muted">Form</dt>
          <dd className="display-number tnum mt-1 text-[1.2rem] leading-none text-on-surface">
            {latest.form !== null ? formatSigned(latest.form) : "—"}
          </dd>
        </div>
      </dl>
      <div className="w-full min-w-0">
        <PmcChart
          points={points}
          rangeStartMs={rangeStartMs}
          todayMs={dateKeyToUtcMs(today)}
          projection={projection}
          rampChart
        />
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">
        {projection && plannedSessions > 0 && projectedEnd ? (
          <>
            Projection uses {plannedSessions} planned{" "}
            {plannedSessions === 1 ? "session" : "sessions"}. By{" "}
            {formatDayShort(projectedEnd.date, true)}: fitness{" "}
            {projectedEnd.ctl.toFixed(1)}, fatigue{" "}
            {projectedEnd.atl.toFixed(1)}, form{" "}
            {formatSigned(projectedEnd.form)}.
          </>
        ) : projection ? (
          "No planned sessions on the calendar in the next 6 weeks, so the projection stays flat."
        ) : (
          "Connect intervals.icu calendar events to project fitness, fatigue, and form from planned workouts."
        )}
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Completed vs planned                                                       */
/* -------------------------------------------------------------------------- */

function formatPlannedValue(
  metric: PlannedActualMetric,
  value: number,
  unitSystem: UnitSystem,
): string {
  if (metric === "load") return Math.round(value).toLocaleString("en-US");
  if (metric === "duration") return formatDurationShort(value);
  return formatDistanceShort(value, unitSystem);
}

function plannedTick(value: number): string {
  if (value === 0) return "0";
  if (value >= 1000) return `${Math.round(value / 1000)}k`;
  return String(Math.round(value));
}

function PlannedTooltip({
  modal,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: PlannedRow }>;
  modal?: { metric: PlannedActualMetric; unitSystem: UnitSystem; series: PlannedActualSeries };
}) {
  const row = payload?.[0]?.payload ?? null;
  if (!row || !modal) return null;
  const items: ChartTooltipItem[] = [
    {
      key: "completed",
      label: "Completed",
      value: formatPlannedValue(modal.metric, row.completed, modal.unitSystem),
      color: "var(--chart-ctl)",
    },
  ];
  if (modal.series.hasPlanned) {
    items.push({
      key: "planned",
      label: "Planned",
      value: formatPlannedValue(modal.metric, row.planned, modal.unitSystem),
      color: "var(--chart-tsb)",
    });
  }
  return <ChartTooltipCard title={row.fullLabel} items={items} />;
}

type PlannedRow = {
  label: string;
  fullLabel: string;
  completed: number;
  planned: number;
};

function PlannedTooltipContent(
  props: {
    active?: boolean;
    payload?: ReadonlyArray<{ payload?: PlannedRow }>;
  },
  modal: {
    metric: PlannedActualMetric;
    unitSystem: UnitSystem;
    series: PlannedActualSeries;
  },
) {
  return <PlannedTooltip {...props} modal={modal} />;
}

export function PlannedActualChart({
  metric,
  activities,
  events,
  range,
  unitSystem,
  weekStartsOn,
  eventsEnabled,
  pending,
  error,
  onRetry,
}: {
  metric: PlannedActualMetric;
  activities: readonly ActivitySummary[];
  events: readonly CalendarEventSummary[];
  range: DateRange;
  unitSystem: UnitSystem;
  weekStartsOn: 0 | 1;
  eventsEnabled: boolean;
  pending: boolean;
  error: boolean;
  onRetry?: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const animationActive = !reduceMotion;
  const series = useMemo(
    () =>
      buildPlannedActualSeries({
        activities,
        events,
        range,
        metric,
        weekStartsOn,
      }),
    [activities, events, metric, range, weekStartsOn],
  );

  if (pending) return <ChartLoading />;
  if (error) return <ChartError onRetry={onRetry} />;
  if (series.buckets.length === 0 || !series.hasCompleted) {
    if (!eventsEnabled && !series.hasPlanned) {
      return (
        <ChartMessage>
          No completed {metric === "load" ? "load" : metric} in this range.
          Connect intervals.icu calendar events to compare against planned
          sessions.
        </ChartMessage>
      );
    }
    return (
      <ChartMessage>
        Nothing planned or completed in this range.
      </ChartMessage>
    );
  }

  const rows: PlannedRow[] = series.buckets.map((bucket) => ({
    label: bucket.label,
    fullLabel: bucket.fullLabel,
    completed: bucket.completed,
    planned: bucket.planned,
  }));
  const tooltipModal = { metric, unitSystem, series };

  return (
    <div className="min-w-0">
      <ul
        aria-label="Chart legend"
        className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted"
      >
        <li className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2.5 rounded-sm bg-[var(--chart-ctl)]"
          />
          Completed
        </li>
        {series.hasPlanned ? (
          <li className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2.5 rounded-sm bg-[var(--chart-tsb)] opacity-60"
            />
            Planned
          </li>
        ) : null}
      </ul>
      <div className="mt-2 h-[200px] w-full min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={rows}
            margin={{ top: 8, right: 8, bottom: 0, left: -12 }}
            barGap={2}
          >
            <CartesianGrid
              stroke="var(--chart-grid)"
              strokeDasharray="3 3"
              vertical={false}
            />
            <XAxis
              dataKey="label"
              tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
              stroke="var(--chart-axis)"
              minTickGap={24}
              interval="preserveStartEnd"
            />
            <YAxis
              tickFormatter={plannedTick}
              tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
              stroke="var(--chart-axis)"
              width={44}
            />
            <Tooltip
              content={(props) => PlannedTooltipContent(props, tooltipModal)}
              cursor={{ fill: "var(--chart-hover, rgba(0, 0, 0, 0.04))" }}
            />
            <Bar
              dataKey="completed"
              name="Completed"
              fill="var(--chart-ctl)"
              radius={[3, 3, 0, 0]}
              maxBarSize={24}
              isAnimationActive={animationActive}
              animationDuration={450}
              animationEasing="ease-out"
            />
            {series.hasPlanned ? (
              <Bar
                dataKey="planned"
                name="Planned"
                fill="var(--chart-tsb)"
                fillOpacity={0.55}
                radius={[3, 3, 0, 0]}
                maxBarSize={24}
                isAnimationActive={animationActive}
                animationDuration={450}
                animationEasing="ease-out"
              />
            ) : null}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">
        {series.granularity === "month" ? "Monthly" : "Weekly"} completed{" "}
        {formatPlannedValue(metric, series.totalCompleted, unitSystem)}
        {series.hasPlanned
          ? ` · planned ${formatPlannedValue(metric, series.totalPlanned, unitSystem)}`
          : ""}
        {!eventsEnabled
          ? " Calendar events need intervals.icu, so only completed work shows."
          : !series.hasPlanned
            ? " No planned sessions in this range."
            : ""}
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Time in zones                                                              */
/* -------------------------------------------------------------------------- */

export function TimeInZonesChart({
  zones,
  range,
  unitSystem,
  pending,
  error,
  onRetry,
}: {
  zones: readonly ActivityZoneSummary[];
  range: DateRange;
  unitSystem: UnitSystem;
  pending: boolean;
  error: boolean;
  onRetry?: () => void;
}) {
  const zoneSets = useMemo(
    () => aggregateZoneSets(zones, range),
    [range, zones],
  );
  if (pending) return <ChartLoading height={240} />;
  if (error) return <ChartError onRetry={onRetry} />;
  if (zoneSets.length === 0) {
    return (
      <ChartMessage>
        No zone totals in this range. Zones appear when activities include
        heart rate, power, or pace.
      </ChartMessage>
    );
  }
  return (
    <div className="min-w-0">
      <ActivityZones zoneSets={zoneSets} unitSystem={unitSystem} group="other" />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Power and pace profiles                                                    */
/* -------------------------------------------------------------------------- */

type ProfileRow = {
  x: number;
  current: number | null;
  previous: number | null;
};

const POWER_TICKS = [5, 15, 60, 300, 1200, 3600];
const POWER_GRID = POWER_CURVE_SECONDS.filter(
  (seconds) => seconds >= 5 && seconds <= 7200,
);
const PACE_GRID = PACE_CURVE_METERS.filter((meters) =>
  [400, 800, 1000, 1609.34, 3000, 5000, 10000, 21097.5, 42195].includes(meters),
);
const PACE_TICKS = [400, 1609.34, 5000, 10000, 21097.5, 42195];

function formatPowerTick(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  return `${Math.round(seconds / 3600)}h`;
}

function formatPowerDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3600) {
    const minutes = Math.round(seconds / 60);
    return `${minutes} min`;
  }
  return `${(seconds / 3600).toFixed(1)} h`;
}

function formatDistanceTick(meters: number): string {
  if (Math.abs(meters - 1609.34) < 1) return "1 mi";
  if (Math.abs(meters - 21097.5) < 1) return "Half";
  if (Math.abs(meters - 42195) < 1) return "Marathon";
  if (meters >= 1000) return `${Math.round(meters / 1000)} km`;
  return `${Math.round(meters)} m`;
}

function formatDistanceLong(meters: number): string {
  if (Math.abs(meters - 1609.34) < 1) return "1 mile";
  if (Math.abs(meters - 21097.5) < 1) return "Half marathon (21.1 km)";
  if (Math.abs(meters - 42195) < 1) return "Marathon (42.2 km)";
  if (meters >= 1000) return `${Math.round(meters / 100) / 10} km`;
  return `${Math.round(meters)} m`;
}

function compactTime(seconds: number): string {
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  }
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function ProfileTooltip({
  active,
  payload,
  kind,
  prevLabel,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: ProfileRow }>;
  kind: "power" | "pace";
  prevLabel: string | null;
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  const title =
    kind === "power"
      ? formatPowerDuration(row.x)
      : formatDistanceLong(row.x);
  const items: ChartTooltipItem[] = [];
  if (row.current !== null) {
    items.push({
      key: "current",
      label: "This range",
      value:
        kind === "power"
          ? `${Math.round(row.current)} W`
          : formatDuration(row.current),
      color: kind === "power" ? "var(--chart-power)" : "var(--chart-pace)",
    });
  }
  if (row.previous !== null && prevLabel) {
    items.push({
      key: "previous",
      label: prevLabel,
      value:
        kind === "power"
          ? `${Math.round(row.previous)} W`
          : formatDuration(row.previous),
      color: "var(--chart-daily)",
    });
  }
  return <ChartTooltipCard title={title} items={items} />;
}

export function ProfileChart({
  kind,
  current,
  previous,
  previousLabel,
  rangeLabel,
  pending,
  error,
  curvesEnabled,
  onRetry,
}: {
  kind: "power" | "pace";
  current: readonly CurvePoint[];
  previous: readonly CurvePoint[];
  previousLabel: string | null;
  rangeLabel: string;
  pending: boolean;
  error: boolean;
  curvesEnabled: boolean;
  onRetry?: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const animationActive = !reduceMotion;
  const rows = useMemo<ProfileRow[]>(() => {
    const grid = kind === "power" ? POWER_GRID : PACE_GRID;
    const result: ProfileRow[] = [];
    for (const x of grid) {
      const now = powerAtDuration(current, x);
      const before = previousLabel ? powerAtDuration(previous, x) : null;
      if (now === null && before === null) continue;
      result.push({ x, current: now, previous: before });
    }
    return result;
  }, [current, kind, previous, previousLabel]);

  const title = kind === "power" ? "Power profile" : "Pace profile";
  if (!curvesEnabled) {
    return (
      <ChartMessage>
        {title} needs intervals.icu or Garmin data. Connect a provider to see
        your best efforts.
      </ChartMessage>
    );
  }
  if (pending) return <ChartLoading height={220} />;
  if (error) return <ChartError onRetry={onRetry} />;
  if (rows.length === 0) {
    return (
      <ChartMessage>
        No {kind === "power" ? "power" : "pace"} best efforts in this range.
      </ChartMessage>
    );
  }

  const hasCurrent = rows.some((row) => row.current !== null);
  const hasPrevious = previousLabel !== null && rows.some((row) => row.previous !== null);
  const color = kind === "power" ? "var(--chart-power)" : "var(--chart-pace)";
  const [minX, maxX] = [rows[0]!.x, rows[rows.length - 1]!.x];
  const ticks = (kind === "power" ? POWER_TICKS : PACE_TICKS).filter(
    (tick) => tick >= minX && tick <= maxX,
  );
  const domain: [number, number] = [minX / 1.08, maxX * 1.08];
  const xTickFormatter = kind === "power" ? formatPowerTick : formatDistanceTick;

  return (
    <div className="min-w-0">
      <ul
        aria-label="Chart legend"
        className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted"
      >
        {hasCurrent ? (
          <li className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-0.5 w-4 rounded-full"
              style={{ backgroundColor: color }}
            />
            {rangeLabel}
          </li>
        ) : null}
        {hasPrevious ? (
          <li className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-0.5 w-4 rounded-full border-t-2 border-dashed border-[var(--chart-daily)]"
            />
            {previousLabel}
          </li>
        ) : null}
      </ul>
      <div className="mt-2 h-[220px] w-full min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={rows}
            margin={{ top: 8, right: 12, bottom: 4, left: kind === "power" ? -16 : 0 }}
          >
            <CartesianGrid
              stroke="var(--chart-grid)"
              strokeDasharray="3 3"
              vertical={false}
            />
            <XAxis
              dataKey="x"
              type="number"
              scale="log"
              domain={domain}
              ticks={ticks}
              allowDataOverflow
              tickFormatter={(value: number) => xTickFormatter(value)}
              tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
              stroke="var(--chart-axis)"
              minTickGap={16}
            />
            <YAxis
              reversed={kind === "pace"}
              tickFormatter={(value: number) =>
                kind === "pace" ? compactTime(value) : String(Math.round(value))
              }
              tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
              stroke="var(--chart-axis)"
              width={kind === "pace" ? 52 : 44}
              domain={["auto", "auto"]}
            />
            <Tooltip
              content={
                <ProfileTooltip
                  kind={kind}
                  prevLabel={hasPrevious ? previousLabel : null}
                />
              }
              cursor={{ stroke: "var(--chart-axis)", strokeWidth: 1 }}
            />
            {hasCurrent ? (
              <Line
                type="monotone"
                dataKey="current"
                name="This range"
                stroke={color}
                strokeWidth={2.25}
                dot={false}
                connectNulls
                isAnimationActive={animationActive}
                animationDuration={450}
                animationEasing="ease-out"
              />
            ) : null}
            {hasPrevious ? (
              <Line
                type="monotone"
                dataKey="previous"
                name={previousLabel ?? "Previous period"}
                stroke="var(--chart-daily)"
                strokeWidth={1.75}
                strokeDasharray="5 4"
                dot={false}
                connectNulls
                isAnimationActive={animationActive}
                animationDuration={450}
                animationEasing="ease-out"
              />
            ) : null}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">
        {kind === "power"
          ? "Best average power for each duration. Higher is stronger."
          : "Fastest time for each distance. Faster is higher on the chart."}
        {previousLabel
          ? hasPrevious
            ? ""
            : ` No earlier efforts to compare for ${previousLabel}.`
          : " This is the full history, so there is no earlier period to compare."}
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Volume by sport                                                            */
/* -------------------------------------------------------------------------- */

type VolumeRow = {
  label: string;
  fullLabel: string;
  run: number;
  ride: number;
  swim: number;
  strength: number;
  walk: number;
  other: number;
};

export function VolumeBySportChart({
  activities,
  range,
  weekStartsOn,
  pending,
  error,
  onRetry,
}: {
  activities: readonly ActivitySummary[];
  range: DateRange;
  weekStartsOn: 0 | 1;
  pending: boolean;
  error: boolean;
  onRetry?: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const animationActive = !reduceMotion;
  const series = useMemo<VolumeSeries>(
    () => buildVolumeSeries(activities, range, "week", weekStartsOn, "time"),
    [activities, range, weekStartsOn],
  );
  if (pending) return <ChartLoading />;
  if (error) return <ChartError onRetry={onRetry} />;
  if (series.total <= 0 || series.buckets.length === 0) {
    return <ChartMessage>No training time in this range.</ChartMessage>;
  }
  const rows: VolumeRow[] = series.buckets.map((bucket) => ({
    label: bucket.label,
    fullLabel: bucket.fullLabel,
    ...bucket.values,
  }));
  return (
    <div className="min-w-0">
      <ul
        aria-label="Chart legend"
        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted"
      >
        {series.groups.map((group) => (
          <li key={group} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2.5 rounded-sm"
              style={{ backgroundColor: SPORT_COLOR_VAR[group] }}
            />
            {SPORT_GROUPS[group].label}
          </li>
        ))}
      </ul>
      <div className="mt-2 h-[200px] w-full min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={rows}
            margin={{ top: 8, right: 8, bottom: 0, left: -8 }}
            barCategoryGap="22%"
          >
            <CartesianGrid
              stroke="var(--chart-grid)"
              strokeDasharray="3 3"
              vertical={false}
            />
            <XAxis
              dataKey="label"
              tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
              stroke="var(--chart-axis)"
              minTickGap={24}
              interval="preserveStartEnd"
            />
            <YAxis
              tickFormatter={(value: number) =>
                value === 0 ? "0" : formatDurationShort(value)
              }
              tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
              stroke="var(--chart-axis)"
              width={56}
            />
            <Tooltip
              cursor={{ fill: "var(--chart-hover, rgba(0, 0, 0, 0.04))" }}
              content={({ active, payload }) => {
                const row = active ? payload?.[0]?.payload as VolumeRow | undefined : undefined;
                if (!row) return null;
                const items: ChartTooltipItem[] = series.groups
                  .filter((group) => row[group] > 0)
                  .map((group) => ({
                    key: group,
                    label: SPORT_GROUPS[group].label,
                    value: formatDurationShort(row[group]),
                    color: SPORT_COLOR_VAR[group],
                  }));
                return (
                  <ChartTooltipCard title={row.fullLabel} items={items} />
                );
              }}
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
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">
        Total {formatDurationShort(series.total)} across{" "}
        {series.groups.length} {series.groups.length === 1 ? "sport" : "sports"}
        {series.autoMonthly
          ? " · monthly bars because the range is long"
          : ""}
        .
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* RPE, feel, intensity and recovery                                          */
/* -------------------------------------------------------------------------- */

export function FeelLoadChart({
  activities,
  range,
  pending,
  error,
  onRetry,
}: {
  activities: readonly ActivitySummary[];
  range: DateRange;
  pending: boolean;
  error: boolean;
  onRetry?: () => void;
}) {
  const series = useMemo(
    () => buildFeelLoadSeries({ activities, range, windowDays: 7 }),
    [activities, range],
  );
  if (pending) return <ChartLoading />;
  if (error) return <ChartError onRetry={onRetry} />;
  return <FeelLoadContent series={series} />;
}

export function RecoveryChart({
  wellness,
  range,
  pending,
  error,
  onRetry,
}: {
  wellness: readonly WellnessDay[];
  range: DateRange;
  pending: boolean;
  error: boolean;
  onRetry?: () => void;
}) {
  const series = useMemo(
    () => buildRecoverySeries({ wellness, range }),
    [range, wellness],
  );
  if (pending) return <ChartLoading height={260} />;
  if (error) return <ChartError onRetry={onRetry} />;
  return <RecoveryContent series={series} />;
}

/* -------------------------------------------------------------------------- */
/* Race reports                                                               */
/* -------------------------------------------------------------------------- */

function raceStatusLabel(report: RaceReport): string {
  if (report.status === "completed") return "Done";
  if (report.status === "upcoming") return "Upcoming";
  return "Missed";
}

function raceCountdown(report: RaceReport): string {
  if (report.daysAway === 0) return "Today";
  if (report.daysAway === 1) return "Tomorrow";
  if (report.daysAway > 1) return `In ${report.daysAway} days`;
  if (report.daysAway === -1) return "Yesterday";
  return `${Math.abs(report.daysAway)} days ago`;
}

export function RaceReportsChart({
  events,
  activities,
  wellness,
  range,
  today,
  unitSystem,
  eventsEnabled,
  pending,
  error,
  onRetry,
}: {
  events: readonly CalendarEventSummary[];
  activities: readonly ActivitySummary[];
  wellness: readonly WellnessDay[];
  range: DateRange;
  today: DateKey;
  unitSystem: UnitSystem;
  eventsEnabled: boolean;
  pending: boolean;
  error: boolean;
  onRetry?: () => void;
}) {
  // Upcoming races inside the projection horizon stay visible in every
  // range, so athletes can see the countdown and form going into race day.
  const reportRange = useMemo<DateRange>(() => {
    const horizon = addDays(today, PMC_PROJECTION_DEFAULT_DAYS);
    return range.to >= horizon ? range : { from: range.from, to: horizon };
  }, [range, today]);
  const reports = useMemo(
    () =>
      buildRaceReports({
        events,
        activities,
        wellness,
        range: reportRange,
        today,
      }),
    [activities, events, reportRange, today, wellness],
  );
  if (pending) return <ChartLoading height={160} />;
  if (error) return <ChartError onRetry={onRetry} />;
  if (!eventsEnabled) {
    return (
      <ChartMessage>
        Race reports need intervals.icu calendar events. Add a race to your
        calendar to track it here.
      </ChartMessage>
    );
  }
  if (reports.length === 0) {
    return (
      <ChartMessage>
        No races in this range. Add a race on the calendar to see its result
        or countdown and your form on the day.
      </ChartMessage>
    );
  }

  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-outline text-xs text-muted">
            <th scope="col" className="py-2 pr-3 font-medium">
              Race
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Date
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Status
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Result
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Form
            </th>
          </tr>
        </thead>
        <tbody>
          {reports.map((report) => {
            const plannedParts: string[] = [];
            if (report.plannedDistanceMeters !== null) {
              plannedParts.push(
                formatDistanceShort(report.plannedDistanceMeters, unitSystem),
              );
            }
            if (report.plannedTimeSeconds !== null) {
              plannedParts.push(formatDuration(report.plannedTimeSeconds));
            }
            const resultParts: string[] = [];
            if (report.status === "completed") {
              if (report.actualTimeSeconds !== null) {
                resultParts.push(formatDuration(report.actualTimeSeconds));
              }
              if (report.actualDistanceMeters !== null) {
                resultParts.push(
                  formatDistanceShort(report.actualDistanceMeters, unitSystem),
                );
              }
              if (report.completionPercent !== null && report.completionPercent < 100) {
                resultParts.push(`${Math.round(report.completionPercent)}% of plan`);
              }
            }
            return (
              <tr
                key={report.eventId}
                className="border-b border-outline/70 last:border-b-0"
              >
                <td className="py-2.5 pr-3 align-top">
                  <span className="font-medium text-on-surface">
                    {report.name}
                  </span>
                  {plannedParts.length > 0 ? (
                    <span className="mt-0.5 block text-xs text-muted">
                      {report.status === "completed" ? "Planned " : ""}
                      {plannedParts.join(" · ")}
                    </span>
                  ) : null}
                </td>
                <td className="tnum whitespace-nowrap py-2.5 pr-3 align-top text-on-surface">
                  {formatDayShort(report.date, true)}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-3 align-top">
                  <span className="inline-flex rounded-full border border-outline bg-surface-muted/60 px-2 py-0.5 text-xs font-medium text-on-surface">
                    {raceStatusLabel(report)}
                  </span>
                </td>
                <td className="py-2.5 pr-3 align-top text-on-surface">
                  {report.status === "completed" ? (
                    resultParts.length > 0 ? (
                      resultParts.join(" · ")
                    ) : (
                      <span className="text-muted">Paired session</span>
                    )
                  ) : report.status === "upcoming" ? (
                    <span className="text-muted">{raceCountdown(report)}</span>
                  ) : (
                    <span className="text-muted">No activity</span>
                  )}
                </td>
                <td className="tnum whitespace-nowrap py-2.5 text-right align-top text-on-surface">
                  {report.form !== null ? formatSigned(report.form) : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-xs leading-relaxed text-muted">
        Form is fitness minus fatigue on the race day. Positive means fresher.
      </p>
    </div>
  );
}
