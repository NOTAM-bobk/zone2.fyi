"use client";

import { useMemo } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BatteryCharging, Zap } from "lucide-react";
import {
  ChartTooltipCard,
  type ChartTooltipItem,
} from "@/components/fitness/chart-tooltip";
import { StatHelp } from "@/components/ui/stat-help";
import { useAthleteCurves } from "@/hooks/use-tools-data";
import {
  POWER_MODEL_HELP,
  buildModeledCurve,
  cleanPowerCurve,
  estimateDfrc,
  fitPowerModel,
  formatTte,
  powerAtDuration,
  singleWorkoutPowerCurve,
  type PowerModel,
} from "@/lib/power-model";
import { POWER_CURVE_SECONDS } from "@/lib/curves";
import { addDays, MIN_DATE_KEY, type DateKey } from "@/lib/date-keys";
import type { ActivityStreams, CurvePoint } from "@/lib/intervals/types";
import { formatDuration } from "@/lib/units";

type CurveRow = {
  seconds: number;
  workout: number | null;
  mmp: number | null;
  modeled: number | null;
};

function curveTick(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3_600) return `${Math.round(seconds / 60)}m`;
  return `${Math.round(seconds / 3_600)}h`;
}

function CurveTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: CurveRow }>;
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  const items: ChartTooltipItem[] = [
    {
      key: "workout",
      label: "This workout",
      value: row.workout === null ? "—" : `${Math.round(row.workout)} W`,
      color: "var(--chart-power)",
    },
  ];
  if (row.mmp !== null) {
    items.push({
      key: "mmp",
      label: "90-day best",
      value: `${Math.round(row.mmp)} W`,
      color: "var(--chart-ctl)",
    });
  }
  if (row.modeled !== null) {
    items.push({
      key: "modeled",
      label: "Model",
      value: `${Math.round(row.modeled)} W`,
      color: "var(--chart-daily)",
    });
  }
  return (
    <ChartTooltipCard
      title={formatDuration(row.seconds)}
      subtitle="Best mean power"
      items={items}
    />
  );
}

function DfrcTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{
    payload?: { timeSeconds: number; dfrcKj: number; percent: number };
  }>;
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <ChartTooltipCard
      title={formatDuration(row.timeSeconds)}
      subtitle="Anaerobic battery"
      items={[
        {
          key: "dfrc",
          label: "Reserve left",
          value: `${row.dfrcKj.toFixed(1)} kJ (${Math.round(row.percent)}%)`,
          color: "var(--chart-core)",
        },
      ]}
    />
  );
}

type ModelSummary = {
  model: PowerModel;
  source: "mmp" | "workout";
};

/**
 * Modeled power metrics, the workout power curve against the 90-day mean
 * maximal power curve, and the anaerobic battery (dFRC). Hidden when the
 * activity has no power stream.
 */
export function ActivityPowerAnalysis({
  streams,
  activityDate,
  ftpWatts,
}: {
  streams: ActivityStreams;
  activityDate: DateKey | null;
  ftpWatts: number | null;
}) {
  const workoutCurve = useMemo(() => singleWorkoutPowerCurve(streams), [streams]);
  const hasWorkoutPower = workoutCurve.length > 0;
  const rangeSpec = useMemo(() => {
    if (!activityDate) return null;
    const start = addDays(activityDate, -89);
    const from = start < MIN_DATE_KEY ? MIN_DATE_KEY : start;
    return `r.${from}.${activityDate}`;
  }, [activityDate]);

  const curvesQuery = useAthleteCurves(
    "power",
    hasWorkoutPower && rangeSpec ? [rangeSpec] : null,
  );
  const mmpCurve = useMemo<CurvePoint[]>(() => {
    const curve = curvesQuery.data?.[0];
    return curve ? cleanPowerCurve(curve.points) : [];
  }, [curvesQuery.data]);

  const summary = useMemo<ModelSummary | null>(() => {
    if (!hasWorkoutPower) return null;
    if (mmpCurve.length > 0) {
      const fromMmp = fitPowerModel(mmpCurve, { ftpWatts });
      if (fromMmp) return { model: fromMmp, source: "mmp" };
    }
    const fromWorkout = fitPowerModel(workoutCurve, { ftpWatts });
    return fromWorkout ? { model: fromWorkout, source: "workout" } : null;
  }, [ftpWatts, hasWorkoutPower, mmpCurve, workoutCurve]);

  const curveRows = useMemo<CurveRow[]>(() => {
    if (!summary || workoutCurve.length === 0) return [];
    const workoutMax = workoutCurve[workoutCurve.length - 1]?.x ?? 0;
    const mmpMax = mmpCurve[mmpCurve.length - 1]?.x ?? 0;
    const maxSeconds = Math.max(workoutMax, mmpMax, 300);
    return POWER_CURVE_SECONDS.filter((seconds) => seconds <= maxSeconds).map(
      (seconds) => ({
        seconds,
        workout: powerAtDuration(workoutCurve, seconds),
        mmp:
          mmpCurve.length > 0 ? powerAtDuration(mmpCurve, seconds) : null,
        // CP + W′ / t only fits sustained efforts. Below 2 minutes it would
        // shout thousands of watts and flatten the rest of the chart.
        modeled:
          seconds >= 120
            ? powerAtDuration(buildModeledCurve(summary.model, seconds), seconds)
            : null,
      }),
    );
  }, [mmpCurve, summary, workoutCurve]);

  const dfrc = useMemo(() => {
    if (!summary) return null;
    return estimateDfrc(streams, {
      cpWatts: summary.model.cpWatts,
      frcJoules: summary.model.wPrimeJoules,
    });
  }, [streams, summary]);

  if (!hasWorkoutPower || !summary) return null;
  const { model } = summary;
  const chartRows = curveRows;
  const maxCurveSeconds = Math.max(
    chartRows[chartRows.length - 1]?.seconds ?? 300,
    300,
  );
  const ticks = [5, 60, 300, 1_200, 3_600, 7_200].filter(
    (value) => value <= maxCurveSeconds,
  );
  const hasMmp = mmpCurve.length > 0;
  const sourceNote = hasMmp
    ? curvesQuery.isPending
      ? "Loading your 90-day best curve."
      : "Modeled from your 90-day mean maximal power curve. The modeled line follows CP + W′ / t."
    : curvesQuery.isPending
      ? "Loading your 90-day best curve. Metrics are modeled from this workout for now."
      : curvesQuery.isError
        ? "Your 90-day best curve could not load. Metrics are modeled from this workout."
        : "No 90-day power curve is available yet. Metrics are modeled from this workout.";

  const tiles = [
    {
      key: "mFtp",
      label: "mFTP",
      value: String(model.mFtpWatts),
      unit: "W",
      caption: "Power you can hold for about an hour.",
      help: POWER_MODEL_HELP.mFtp,
    },
    {
      key: "frc",
      label: "FRC",
      value: model.frcKj.toFixed(1),
      unit: "kJ",
      caption: "Work above FTP before you are spent.",
      help: POWER_MODEL_HELP.frc,
    },
    {
      key: "pmax",
      label: "Pmax",
      value: String(model.pmaxWatts),
      unit: "W",
      caption: "Your top sprint power.",
      help: POWER_MODEL_HELP.pmax,
    },
    {
      key: "tte",
      label: "TTE",
      value: formatTte(model.tteSeconds),
      unit: "",
      caption: "How long you can hold near FTP.",
      help: POWER_MODEL_HELP.tte,
    },
  ];

  return (
    <section
      aria-labelledby="power-analysis-heading"
      className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel sm:p-8"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-container text-on-primary-container">
          <Zap aria-hidden="true" className="size-5" strokeWidth={1.8} />
        </span>
        <div className="min-w-0">
          <h2
            id="power-analysis-heading"
            className="display-title text-[1.35rem] leading-tight text-on-surface"
          >
            Power model and peak power
          </h2>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">
            {sourceNote}
          </p>
        </div>
      </div>

      <dl className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <div
            key={tile.key}
            className="min-w-0 rounded-xl border border-outline bg-surface-muted/40 p-4"
          >
            <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
              {tile.label}
              <StatHelp label={tile.label}>{tile.help}</StatHelp>
            </dt>
            <dd className="mt-1.5">
              <span className="display-number tnum break-words text-[1.45rem] leading-none text-on-surface">
                {tile.value}
              </span>
              {tile.unit ? (
                <span className="ml-1 text-sm font-medium text-muted">
                  {tile.unit}
                </span>
              ) : null}
              <span className="mt-1.5 block text-xs leading-snug text-muted">
                {tile.caption}
              </span>
            </dd>
          </div>
        ))}
      </dl>

      <div className="mt-6 min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 className="text-sm font-semibold text-on-surface">
            Power curve
          </h3>
          <ul
            aria-label="Power curve legend"
            className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted"
          >
            <li className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="h-0.5 w-4 rounded-full bg-[var(--chart-power)]"
              />
              This workout
            </li>
            {hasMmp ? (
              <li className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-0.5 w-4 rounded-full bg-[var(--chart-ctl)]"
                />
                90-day best
              </li>
            ) : null}
            <li className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="h-0 w-4 border-t-2 border-dashed border-[var(--chart-daily)]"
              />
              Model
            </li>
          </ul>
        </div>
        <div className="mt-3 h-[260px] w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={chartRows}
              margin={{ top: 8, right: 12, bottom: 4, left: 0 }}
            >
              <CartesianGrid
                stroke="var(--chart-grid)"
                strokeDasharray="3 3"
                vertical={false}
              />
              <XAxis
                dataKey="seconds"
                type="number"
                scale="log"
                domain={[1, maxCurveSeconds]}
                ticks={ticks}
                tickFormatter={curveTick}
                tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                stroke="var(--chart-axis)"
                allowDataOverflow
              />
              <YAxis
                width={44}
                tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                stroke="var(--chart-axis)"
                tickFormatter={(value: number) => String(Math.round(value))}
                domain={[0, "auto"]}
              />
              <Tooltip
                content={<CurveTooltip />}
                cursor={{ stroke: "var(--chart-axis)", strokeWidth: 1 }}
              />
              <Line
                type="monotone"
                dataKey="mmp"
                name="90-day best"
                stroke="var(--chart-ctl)"
                strokeWidth={2}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="modeled"
                name="Model"
                stroke="var(--chart-daily)"
                strokeWidth={1.5}
                strokeDasharray="4 4"
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="workout"
                name="This workout"
                stroke="var(--chart-power)"
                strokeWidth={2}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Duration runs on a log scale, so short sprints and long efforts fit
          on one chart. Power is in watts. The modeled line starts at 2
          minutes, where CP + W′ / t fits.
        </p>
      </div>

      {dfrc ? (
        <div className="mt-6 min-w-0 border-t border-outline pt-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-on-surface">
                <BatteryCharging
                  aria-hidden="true"
                  className="size-4 text-primary"
                />
                Anaerobic battery (dFRC)
                <StatHelp label="dFRC">{POWER_MODEL_HELP.dfrc}</StatHelp>
              </h3>
              <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted">
                Starts full at {dfrc.frcKj.toFixed(1)} kJ. Power above{" "}
                {model.cpWatts} W drains it. Power below recharges it at half
                rate.
              </p>
            </div>
          </div>
          <p className="mt-3 text-sm text-on-surface">
            Lowest level{" "}
            <span className="tnum font-semibold">
              {dfrc.minKj.toFixed(1)} kJ
            </span>{" "}
            ({Math.round(dfrc.minPercent)}%) at{" "}
            <span className="tnum font-semibold">
              {formatDuration(dfrc.minTimeSeconds)}
            </span>
            . Ends at {dfrc.endKj.toFixed(1)} kJ. Spent{" "}
            {dfrc.expendedKj.toFixed(1)} kJ above threshold.
          </p>
          <div className="mt-3 h-[200px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={dfrc.points}
                margin={{ top: 8, right: 12, bottom: 4, left: 0 }}
              >
                <defs>
                  <linearGradient id="dfrcFill" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="0%"
                      stopColor="var(--chart-core)"
                      stopOpacity={0.34}
                    />
                    <stop
                      offset="100%"
                      stopColor="var(--chart-core)"
                      stopOpacity={0.04}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke="var(--chart-grid)"
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="timeSeconds"
                  type="number"
                  domain={[0, "dataMax"]}
                  tickFormatter={(value: number) => formatDuration(value)}
                  tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                  stroke="var(--chart-axis)"
                  minTickGap={36}
                />
                <YAxis
                  width={40}
                  domain={[0, dfrc.frcKj]}
                  tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                  stroke="var(--chart-axis)"
                  tickFormatter={(value: number) => value.toFixed(0)}
                />
                <Tooltip
                  content={<DfrcTooltip />}
                  cursor={{ stroke: "var(--chart-axis)", strokeWidth: 1 }}
                />
                <Area
                  type="monotone"
                  dataKey="dfrcKj"
                  name="Reserve left"
                  stroke="var(--chart-core)"
                  strokeWidth={2}
                  fill="url(#dfrcFill)"
                  dot={false}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Battery reserve in kilojoules (kJ) over the workout.
          </p>
        </div>
      ) : null}
    </section>
  );
}
