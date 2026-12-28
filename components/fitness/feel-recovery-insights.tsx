"use client";

import { useMemo } from "react";
import { useReducedMotion } from "motion/react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { HeartPulse, Smile } from "lucide-react";
import {
  ChartTooltipCard,
  type ChartTooltipItem,
} from "@/components/fitness/chart-tooltip";
import { Reveal } from "@/components/ui/reveal";
import {
  buildFeelLoadSeries,
  buildRecoverySeries,
  type FeelLoadPoint,
  type FeelLoadSeries,
  type RecoveryPoint,
  type RecoverySeries,
} from "@/lib/dashboard-data";
import {
  formatDayMonth,
  formatDayShort,
} from "@/lib/calendar-format";
import type { DateRange } from "@/lib/calendar";
import { utcMsToDateKey } from "@/lib/date-keys";
import { feelLabel } from "@/lib/activity-trends";
import type { ActivitySummary, WellnessDay } from "@/lib/intervals/types";

type RecoveryMetricKey = "hrv" | "restingHr" | "sleepHours";

function formatSigned(value: number, digits = 1): string {
  const rounded = Math.round(value * 10 ** digits) / 10 ** digits;
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(digits)}`;
}

function FeelTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: FeelLoadPoint }>;
}) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  const items: ChartTooltipItem[] = [];
  if (point.rpe !== null) {
    items.push({
      key: "rpe",
      label: "RPE",
      value: `${point.rpe.toFixed(1)}/10`,
      color: "var(--chart-power)",
    });
  }
  if (point.feel !== null) {
    const label = feelLabel(point.feel);
    items.push({
      key: "feel",
      label: "Feel",
      value: `${point.feel.toFixed(1)}${label ? ` · ${label}` : ""}`,
      color: "var(--chart-ctl)",
    });
  }
  if (point.intensity !== null) {
    items.push({
      key: "intensity",
      label: "Intensity factor",
      value: `${Math.round(point.intensity)}%`,
      color: "var(--chart-tsb)",
    });
  }
  return (
    <ChartTooltipCard
      title={formatDayShort(point.date, true)}
      subtitle="7-day rolling average"
      items={items}
    />
  );
}

function RecoveryTooltip({
  active,
  payload,
  unit,
  digits,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: RecoveryPoint & { value: number | null } }>;
  unit: string;
  digits: number;
}) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <ChartTooltipCard
      title={formatDayShort(point.date, true)}
      subtitle="7-day rolling average"
      items={[
        {
          key: "value",
          label: "Average",
          value:
            point.value === null
              ? "—"
              : `${point.value.toFixed(digits)} ${unit}`.trim(),
        },
      ]}
    />
  );
}

const FEEL_CHART_HEIGHT = 200;
const RECOVERY_CHART_HEIGHT = 92;

/** Chart and summary tiles for 7-day RPE, feel, and intensity factor. */
export function FeelLoadContent({ series }: { series: FeelLoadSeries }) {
  const reduceMotion = useReducedMotion();
  const animationActive = !reduceMotion;
  if (series.points.length === 0 || !series.summary) {
    return (
      <p className="rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-3 text-sm leading-relaxed text-muted">
        No RPE, feel, or intensity data in this range. Add RPE and feel to an
        activity to start the trend.
      </p>
    );
  }
  const { summary } = series;
  return (
    <>
      <dl className="grid grid-cols-3 gap-2">
        <div className="min-w-0 rounded-xl border border-outline bg-surface-muted/40 px-3 py-2.5">
          <dt className="text-xs text-muted">RPE</dt>
          <dd className="display-number tnum mt-1 text-[1.2rem] leading-none text-on-surface">
            {summary.rpe !== null ? `${summary.rpe.toFixed(1)}/10` : "—"}
          </dd>
        </div>
        <div className="min-w-0 rounded-xl border border-outline bg-surface-muted/40 px-3 py-2.5">
          <dt className="text-xs text-muted">Feel</dt>
          <dd className="mt-1 text-[0.95rem] font-semibold leading-tight text-on-surface">
            {summary.feelLabel ?? "—"}
            {summary.feel !== null ? (
              <span className="tnum mt-0.5 block text-xs font-medium text-muted">
                {summary.feel.toFixed(1)} of 5
              </span>
            ) : null}
          </dd>
        </div>
        <div className="min-w-0 rounded-xl border border-outline bg-surface-muted/40 px-3 py-2.5">
          <dt className="text-xs text-muted">Intensity</dt>
          <dd className="display-number tnum mt-1 text-[1.2rem] leading-none text-on-surface">
            {summary.intensity !== null
              ? `${Math.round(summary.intensity)}%`
              : "—"}
          </dd>
        </div>
      </dl>
      <ul
        aria-label="Effort chart legend"
        className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted"
      >
        <li className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-0.5 w-4 rounded-full bg-[var(--chart-power)]"
          />
          RPE
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-0.5 w-4 rounded-full bg-[var(--chart-ctl)]"
          />
          Feel (stronger is higher)
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-0.5 w-4 rounded-full bg-[var(--chart-tsb)]"
          />
          Intensity factor
        </li>
      </ul>
      <div
        className="mt-2 w-full min-w-0"
        style={{ height: FEEL_CHART_HEIGHT }}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={series.points}
            margin={{ top: 8, right: 12, bottom: 4, left: -18 }}
          >
            <CartesianGrid
              stroke="var(--chart-grid)"
              strokeDasharray="3 3"
              vertical={false}
            />
            <XAxis
              dataKey="timeMs"
              type="number"
              domain={["dataMin", "dataMax"]}
              tickFormatter={(value: number) =>
                formatDayMonth(utcMsToDateKey(value))
              }
              tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
              stroke="var(--chart-axis)"
              minTickGap={28}
            />
            <YAxis
              domain={[0, 100]}
              ticks={[0, 25, 50, 75, 100]}
              tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
              stroke="var(--chart-axis)"
              width={40}
            />
            <Tooltip
              content={<FeelTooltip />}
              cursor={{ stroke: "var(--chart-axis)", strokeWidth: 1 }}
            />
            <Line
              type="monotone"
              dataKey="rpeIndex"
              name="RPE"
              stroke="var(--chart-power)"
              strokeWidth={2}
              dot={false}
              connectNulls
              isAnimationActive={animationActive}
              animationDuration={450}
              animationEasing="ease-out"
            />
            <Line
              type="monotone"
              dataKey="feelIndex"
              name="Feel"
              stroke="var(--chart-ctl)"
              strokeWidth={2}
              dot={false}
              connectNulls
              isAnimationActive={animationActive}
              animationDuration={450}
              animationEasing="ease-out"
            />
            <Line
              type="monotone"
              dataKey="intensityIndex"
              name="Intensity factor"
              stroke="var(--chart-tsb)"
              strokeWidth={2}
              dot={false}
              connectNulls
              isAnimationActive={animationActive}
              animationDuration={450}
              animationEasing="ease-out"
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        All three lines sit on a 0–100 scale so they can share one chart: RPE ×
        10, feel from weak (low) to strong (high), and intensity factor in
        percent.
      </p>
    </>
  );
}

/** Tiles and mini charts for 7-day HRV, resting heart rate, and sleep. */
export function RecoveryContent({ series }: { series: RecoverySeries }) {
  const reduceMotion = useReducedMotion();
  const animationActive = !reduceMotion;
  if (!series.hasData || !series.summary) {
    return (
      <p className="rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-3 text-sm leading-relaxed text-muted">
        No HRV, resting heart rate, or sleep data in this range. Sync a
        wearable that records them to see recovery trends.
      </p>
    );
  }
  const { summary } = series;
  const metrics: {
    key: RecoveryMetricKey;
    label: string;
    unit: string;
    digits: number;
    color: string;
  }[] = [
    { key: "hrv", label: "HRV", unit: "ms", digits: 0, color: "var(--chart-ctl)" },
    {
      key: "restingHr",
      label: "Resting heart rate",
      unit: "bpm",
      digits: 0,
      color: "var(--chart-hr)",
    },
    {
      key: "sleepHours",
      label: "Sleep",
      unit: "h",
      digits: 1,
      color: "var(--chart-tsb)",
    },
  ];

  return (
    <div className="space-y-4">
      {metrics.map((metric) => {
        const entry = summary[metric.key];
        if (entry.average === null) return null;
        const hasBaseline = entry.baseline !== null;
        const delta = hasBaseline
          ? entry.average - (entry.baseline ?? 0)
          : null;
        const chartData = series.points.map((point) => ({
          ...point,
          value: point[metric.key],
        }));
        return (
          <div key={metric.key} className="min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <p className="text-xs font-medium text-muted">{metric.label}</p>
              <p className="tnum text-sm text-on-surface">
                <span className="font-semibold">
                  {entry.average.toFixed(metric.digits)} {metric.unit}
                </span>
                {hasBaseline ? (
                  <span className="ml-2 text-xs text-muted">
                    4-week baseline{" "}
                    {entry.baseline!.toFixed(metric.digits)} {metric.unit}
                    {delta !== null ? (
                      <span className="ml-1 font-medium text-on-surface">
                        ({formatSigned(delta, metric.digits)})
                      </span>
                    ) : null}
                  </span>
                ) : (
                  <span className="ml-2 text-xs text-muted">
                    Building a 4-week baseline
                  </span>
                )}
              </p>
            </div>
            <div
              className="mt-1 w-full min-w-0"
              style={{ height: RECOVERY_CHART_HEIGHT }}
            >
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={chartData}
                  margin={{ top: 4, right: 8, bottom: 0, left: 0 }}
                >
                  <XAxis
                    dataKey="timeMs"
                    hide
                    type="number"
                    domain={["dataMin", "dataMax"]}
                  />
                  <YAxis hide domain={["auto", "auto"]} />
                  {hasBaseline ? (
                    <ReferenceLine
                      y={entry.baseline!}
                      stroke="var(--chart-axis)"
                      strokeDasharray="4 4"
                      strokeWidth={1}
                    />
                  ) : null}
                  <Tooltip
                    content={
                      <RecoveryTooltip
                        unit={metric.unit}
                        digits={metric.digits}
                      />
                    }
                    cursor={{ stroke: "var(--chart-axis)", strokeWidth: 1 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="value"
                    name={metric.label}
                    stroke={metric.color}
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={animationActive}
                    animationDuration={450}
                    animationEasing="ease-out"
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * 7-day RPE, feel, and intensity factor next to HRV, resting heart rate, and
 * sleep. Sections with no data show a short note instead of an empty chart.
 */
export function FeelRecoveryInsights({
  activities,
  wellness,
  range,
}: {
  activities: readonly ActivitySummary[];
  wellness: readonly WellnessDay[];
  range: DateRange;
}) {
  const feel = useMemo(
    () => buildFeelLoadSeries({ activities, range, windowDays: 7 }),
    [activities, range],
  );
  const recovery = useMemo(
    () => buildRecoverySeries({ wellness, range }),
    [range, wellness],
  );

  return (
    <Reveal>
      <div className="grid gap-4 lg:grid-cols-2">
        <section
          aria-labelledby="feel-heading"
          className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
        >
          <div className="flex items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface-container text-muted">
              <Smile aria-hidden="true" className="size-4" />
            </span>
            <div className="min-w-0">
              <h2
                id="feel-heading"
                className="display-title text-[1.2rem] leading-tight text-on-surface"
              >
                Effort and feel
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                7-day trends for RPE and how you felt, next to intensity
                factor (effort as a share of FTP or threshold pace).
              </p>
            </div>
          </div>
          <div className="mt-4">
            <FeelLoadContent series={feel} />
          </div>
        </section>

        <section
          aria-labelledby="recovery-insights-heading"
          className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
        >
          <div className="flex items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface-container text-muted">
              <HeartPulse aria-hidden="true" className="size-4" />
            </span>
            <div className="min-w-0">
              <h2
                id="recovery-insights-heading"
                className="display-title text-[1.2rem] leading-tight text-on-surface"
              >
                Recovery
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                HRV, resting heart rate, and sleep. The 7-day average is
                compared with the 4 weeks before it.
              </p>
            </div>
          </div>
          <div className="mt-4">
            <RecoveryContent series={recovery} />
          </div>
        </section>
      </div>
    </Reveal>
  );
}
