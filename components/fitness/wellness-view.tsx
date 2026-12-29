"use client";

import { useMemo } from "react";
import {
  RecoverySignalsChart,
  SleepQualityChart,
  WellnessBalanceChart,
} from "@/components/fitness/wellness-charts";
import { WellnessTrendChart } from "@/components/fitness/wellness-trend-chart";
import { AnimatedValue } from "@/components/ui/animated-value";
import { Reveal } from "@/components/ui/reveal";
import { StatHelp } from "@/components/ui/stat-help";
import type { DateRange } from "@/lib/calendar";
import { formatDayShort } from "@/lib/calendar-format";
import { dateKeyToUtcMs, MIN_DATE_KEY } from "@/lib/date-keys";
import type { WellnessDay } from "@/lib/intervals/types";
import type { UnitSystem } from "@/lib/units";
import { cn } from "@/lib/utils";
import {
  buildWellnessBalance,
  buildWellnessSummaries,
  formatWellnessDeltaPct,
  formatWellnessValue,
  getWellnessMetric,
  type WellnessMetricId,
  type WellnessMetricSeries,
  type WellnessMetricSummary,
} from "@/lib/wellness";

/** Plain-language help for each wellness metric. */
const WELLNESS_HELP: Record<WellnessMetricId, string> = {
  hrv: "Heart rate variability is the change in time between heartbeats. Higher values often mean good recovery. Compare it with your own normal range, not with other people.",
  restingHeartRate:
    "Resting heart rate is your pulse when fully at rest, usually measured on waking. A rise of several beats can be a sign of tiredness or illness.",
  sleep:
    "Sleep is time asleep each night. Most adults need 7 to 9 hours for training to stick and recovery to keep up.",
  sleepScore:
    "Sleep score is intervals.icu's rating of your sleep quality. It uses how long and how restfully you slept.",
  readiness:
    "Readiness estimates how ready you are to train today. Wearables base it on sleep, HRV, and resting heart rate.",
  steps:
    "Steps count daily movement inside and outside training. They show how active your easy days are.",
  weight:
    "Body weight is shown in your chosen units. Day-to-day changes are mostly water, so read the trend instead of single days.",
  bodyFat:
    "Body fat is the share of your weight that is fat, measured by a connected scale. Read the trend over weeks, not single days.",
};

function seriesRangeStart(
  item: WellnessMetricSeries,
  range: DateRange,
): number {
  return range.from === MIN_DATE_KEY && item.points.length > 0
    ? (item.points[0]?.timeMs ?? dateKeyToUtcMs(range.to))
    : dateKeyToUtcMs(range.from);
}

function formatRangeEdge(
  id: WellnessMetricId,
  value: number | null,
  unitSystem: UnitSystem,
): string {
  return value === null ? "—" : formatWellnessValue(id, value, unitSystem);
}

function summarizeTrend(
  series: WellnessMetricSeries,
  summary: WellnessMetricSummary | undefined,
  unitSystem: UnitSystem,
  from: string,
  to: string,
): string {
  const definition = getWellnessMetric(series.id);
  if (!series.latest || series.latest.value === null) {
    return `${definition.label} trend. No readings in this range.`;
  }
  const latestValue = formatWellnessValue(
    series.id,
    series.latest.value,
    unitSystem,
  );
  const latest = series.id === "steps" ? `${latestValue} steps` : latestValue;
  const rolling =
    series.rolling !== null
      ? formatWellnessValue(series.id, series.rolling, unitSystem)
      : "not available";
  const baseline =
    summary?.baselineChangePct !== null &&
    summary?.baselineChangePct !== undefined
      ? ` Change against the 4-week baseline is ${formatWellnessDeltaPct(summary.baselineChangePct)}.`
      : "";
  return `${definition.label} trend from ${from} to ${to}. Latest reading ${latest} on ${formatDayShort(
    series.latest.date,
    true,
  )}. 7-day average ${rolling}.${baseline}`;
}

function DeltaChip({ changePct }: { changePct: number | null }) {
  if (changePct === null) return null;
  const rounded = Math.round(changePct);
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-1.5 py-0.5 text-[0.65rem] font-medium leading-none",
        rounded === 0
          ? "bg-surface-container text-muted"
          : "bg-surface-container/80 text-on-surface",
      )}
    >
      {formatWellnessDeltaPct(changePct)} vs 4-week baseline
    </span>
  );
}

/**
 * Wellness block on the combined Fitness & wellness page: latest readings,
 * balance against your own 4-week baseline, paired recovery and sleep
 * charts, and a daily and 7-day rolling trend for each metric with data.
 */
export function WellnessSection({
  series,
  wellness,
  range,
  unitSystem,
}: {
  series: readonly WellnessMetricSeries[];
  wellness: readonly WellnessDay[];
  range: DateRange;
  unitSystem: UnitSystem;
}) {
  const summaries = useMemo(
    () => buildWellnessSummaries(wellness, range, unitSystem),
    [range, unitSystem, wellness],
  );
  const balance = useMemo(() => buildWellnessBalance(summaries), [summaries]);
  const summaryById = useMemo(
    () => new Map(summaries.map((summary) => [summary.id, summary])),
    [summaries],
  );
  const activeSeries = series.filter((item) => item.latest !== null);
  if (activeSeries.length === 0) return null;

  const hrvSeries = series.find((item) => item.id === "hrv") ?? null;
  const restingHrSeries =
    series.find((item) => item.id === "restingHeartRate") ?? null;
  const sleepSeries = series.find((item) => item.id === "sleep") ?? null;
  const sleepScoreSeries =
    series.find((item) => item.id === "sleepScore") ?? null;

  const showRecoveryPair = Boolean(
    hrvSeries &&
      restingHrSeries &&
      hrvSeries.latest &&
      restingHrSeries.latest &&
      hrvSeries.points.length >= 2 &&
      restingHrSeries.points.length >= 2,
  );
  const showSleepPair = Boolean(
    sleepSeries &&
      sleepScoreSeries &&
      sleepSeries.latest &&
      sleepScoreSeries.latest &&
      sleepSeries.points.length >= 2 &&
      sleepScoreSeries.points.length >= 2,
  );
  const rangeEndMs = dateKeyToUtcMs(range.to);

  return (
    <section aria-labelledby="wellness-heading" className="space-y-3">
      <Reveal>
        <div>
          <h2
            id="wellness-heading"
            className="display-title text-[1.35rem] text-on-surface"
          >
            Wellness
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            Latest readings, your own baseline, and daily trends from your
            connected sources.
          </p>
        </div>
      </Reveal>

      <Reveal>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {activeSeries.map((item) => {
            const latest = item.latest;
            if (!latest || latest.value === null) return null;
            const summary = summaryById.get(item.id);
            const rolling =
              item.rolling !== null
                ? formatWellnessValue(item.id, item.rolling, unitSystem)
                : "—";
            return (
              <div
                key={item.id}
                className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel transition-[border-color,transform] duration-200 ease-out hover:-translate-y-0.5 hover:border-outline-strong"
              >
                <dt className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
                  <span className="truncate">
                    {getWellnessMetric(item.id).label}
                  </span>
                  <StatHelp label={getWellnessMetric(item.id).label}>
                    {WELLNESS_HELP[item.id]}
                  </StatHelp>
                </dt>
                <dd className="display-number mt-1.5 break-words text-[1.5rem] leading-none text-on-surface">
                  <AnimatedValue
                    text={formatWellnessValue(item.id, latest.value, unitSystem)}
                  />
                </dd>
                <dd className="mt-1.5 text-xs text-muted">
                  {formatDayShort(latest.date)}
                </dd>
                <dd className="tnum mt-1.5 text-xs text-muted">
                  7-day avg{" "}
                  <span className="font-semibold text-on-surface">
                    <AnimatedValue text={rolling} />
                  </span>
                </dd>
                {summary && summary.baselineChangePct !== null ? (
                  <dd className="mt-2">
                    <DeltaChip changePct={summary.baselineChangePct} />
                  </dd>
                ) : null}
              </div>
            );
          })}
        </dl>
      </Reveal>

      {balance.length >= 2 ? (
        <Reveal>
          <section
            aria-labelledby="wellness-balance-heading"
            className="rounded-2xl surface-3d p-4 shadow-panel transition-[border-color] duration-200 hover:border-outline-strong sm:p-5"
          >
            <div className="min-w-0">
              <h2
                id="wellness-balance-heading"
                className="display-title flex items-center gap-2 text-[1.2rem] text-on-surface"
              >
                Balance vs your baseline
                <StatHelp label="Balance vs your baseline">
                  Each bar is your 7-day average as a percent of your own
                  4-week baseline, the 28 days before it. 100% means you are on
                  your normal level. A bar left of the line sits below your
                  baseline; right of it sits above.
                </StatHelp>
              </h2>
              <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-muted">
                Each bar is your 7-day average as a percent of your own 4-week
                baseline. The line at 100% is your normal level. Compare each
                metric with its own normal, not with the other metrics.
              </p>
            </div>
            <div className="mt-3">
              <WellnessBalanceChart points={balance} unitSystem={unitSystem} />
              <p className="sr-only">
                Baseline balance.{" "}
                {balance
                  .map(
                    (point) =>
                      `${point.label} 7-day average ${formatWellnessValue(
                        point.id,
                        point.average7,
                        unitSystem,
                      )} against a 4-week baseline of ${formatWellnessValue(
                        point.id,
                        point.baseline28,
                        unitSystem,
                      )}, ${formatWellnessDeltaPct(point.changePct)}.`,
                  )
                  .join(" ")}
              </p>
            </div>
          </section>
        </Reveal>
      ) : null}

      {showRecoveryPair || showSleepPair ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {showRecoveryPair && hrvSeries && restingHrSeries ? (
            <Reveal className="min-w-0">
              <section
                aria-labelledby="wellness-recovery-pair-heading"
                className="h-full rounded-2xl surface-3d p-4 shadow-panel transition-[border-color] duration-200 hover:border-outline-strong sm:p-5"
              >
                <h2
                  id="wellness-recovery-pair-heading"
                  className="display-title flex items-center gap-2 text-[1.2rem] text-on-surface"
                >
                  HRV and resting heart rate
                  <StatHelp label="HRV and resting heart rate">
                    HRV is the change in time between heartbeats and resting
                    heart rate is your pulse at rest. Both lines here are
                    7-day averages, so daily noise is smoothed out.
                  </StatHelp>
                </h2>
                <p className="mt-0.5 max-w-xl text-xs leading-relaxed text-muted">
                  7-day rolling averages. When HRV rises and resting heart
                  rate falls, recovery is usually good. When both move the
                  other way, take it easier.
                </p>
                <ul
                  aria-label="Chart legend"
                  className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.68rem] text-muted"
                >
                  <li className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="h-0.5 w-4 rounded-full bg-[var(--chart-ctl)]"
                    />
                    HRV (ms, left)
                  </li>
                  <li className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="h-0.5 w-4 rounded-full bg-[var(--chart-atl)]"
                    />
                    Resting HR (bpm, right)
                  </li>
                </ul>
                <div className="mt-2">
                  <RecoverySignalsChart
                    hrv={hrvSeries}
                    restingHeartRate={restingHrSeries}
                    rangeStartMs={seriesRangeStart(hrvSeries, range)}
                    rangeEndMs={rangeEndMs}
                  />
                  <p className="sr-only">
                    HRV and resting heart rate 7-day averages from{" "}
                    {range.from} to {range.to}. Latest HRV{" "}
                    {hrvSeries.rolling !== null
                      ? formatWellnessValue("hrv", hrvSeries.rolling, "metric")
                      : "not available"}
                    , latest resting heart rate{" "}
                    {restingHrSeries.rolling !== null
                      ? formatWellnessValue(
                          "restingHeartRate",
                          restingHrSeries.rolling,
                          "metric",
                        )
                      : "not available"}
                    .
                  </p>
                </div>
              </section>
            </Reveal>
          ) : null}

          {showSleepPair && sleepSeries && sleepScoreSeries ? (
            <Reveal className="min-w-0" delay={0.06}>
              <section
                aria-labelledby="wellness-sleep-pair-heading"
                className="h-full rounded-2xl surface-3d p-4 shadow-panel transition-[border-color] duration-200 hover:border-outline-strong sm:p-5"
              >
                <h2
                  id="wellness-sleep-pair-heading"
                  className="display-title flex items-center gap-2 text-[1.2rem] text-on-surface"
                >
                  Sleep duration and score
                  <StatHelp label="Sleep duration and score">
                    Sleep duration is time asleep. Sleep score is your
                    wearable&apos;s rating of sleep quality from 0 to 100.
                    Both lines are 7-day averages.
                  </StatHelp>
                </h2>
                <p className="mt-0.5 max-w-xl text-xs leading-relaxed text-muted">
                  7-day rolling averages. Bars show hours asleep on the left
                  axis; the line shows sleep score out of 100 on the right.
                  Aim for 7 to 9 hours and a score that holds near your own
                  normal.
                </p>
                <ul
                  aria-label="Chart legend"
                  className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.68rem] text-muted"
                >
                  <li className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="size-2 rounded-sm bg-[var(--chart-tsb)] opacity-60"
                    />
                    Sleep time (h, left)
                  </li>
                  <li className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="h-0.5 w-4 rounded-full bg-[var(--chart-sleep-score)]"
                    />
                    Sleep score (right)
                  </li>
                </ul>
                <div className="mt-2">
                  <SleepQualityChart
                    sleep={sleepSeries}
                    sleepScore={sleepScoreSeries}
                    rangeStartMs={seriesRangeStart(sleepSeries, range)}
                    rangeEndMs={rangeEndMs}
                  />
                  <p className="sr-only">
                    Sleep duration and sleep score 7-day averages from{" "}
                    {range.from} to {range.to}. Latest sleep{" "}
                    {sleepSeries.rolling !== null
                      ? formatWellnessValue(
                          "sleep",
                          sleepSeries.rolling,
                          "metric",
                        )
                      : "not available"}
                    , latest sleep score{" "}
                    {sleepScoreSeries.rolling !== null
                      ? formatWellnessValue(
                          "sleepScore",
                          sleepScoreSeries.rolling,
                          "metric",
                        )
                      : "not available"}
                    .
                  </p>
                </div>
              </section>
            </Reveal>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {activeSeries.map((item, index) => {
          const definition = getWellnessMetric(item.id);
          const latest = item.latest;
          if (!latest || latest.value === null) return null;
          const summary = summaryById.get(item.id);
          const rangeStartMs = seriesRangeStart(item, range);
          const rolling =
            item.rolling !== null
              ? formatWellnessValue(item.id, item.rolling, unitSystem)
              : "—";
          return (
            <Reveal
              key={item.id}
              className="min-w-0"
              delay={(index % 2) * 0.06}
            >
              <section
                aria-labelledby={`wellness-trend-${item.id}`}
                className="h-full rounded-2xl surface-3d p-4 shadow-panel transition-[border-color] duration-200 hover:border-outline-strong sm:p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                  <div className="min-w-0">
                    <h3
                      id={`wellness-trend-${item.id}`}
                      className="display-title flex items-center gap-2 text-[1.25rem] text-on-surface"
                    >
                      {definition.label}
                      <StatHelp label={definition.label}>
                        {WELLNESS_HELP[item.id]}
                      </StatHelp>
                    </h3>
                  </div>
                  <div className="text-right">
                    <p className="tnum text-sm font-semibold text-on-surface">
                      <AnimatedValue
                        text={formatWellnessValue(
                          item.id,
                          latest.value,
                          unitSystem,
                        )}
                      />
                    </p>
                    <p className="tnum text-[0.68rem] text-muted">
                      7-day avg <AnimatedValue text={rolling} />
                    </p>
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[0.68rem] text-muted">
                  {summary && summary.rangeMin !== null && summary.rangeMax !== null ? (
                    <span className="tnum">
                      Range{" "}
                      <span className="font-medium text-on-surface">
                        {formatRangeEdge(item.id, summary.rangeMin, unitSystem)}
                        {" – "}
                        {formatRangeEdge(item.id, summary.rangeMax, unitSystem)}
                      </span>
                    </span>
                  ) : null}
                  {summary && summary.rangeAverage !== null ? (
                    <span className="tnum">
                      Avg{" "}
                      <span className="font-medium text-on-surface">
                        {formatRangeEdge(
                          item.id,
                          summary.rangeAverage,
                          unitSystem,
                        )}
                      </span>
                    </span>
                  ) : null}
                  {summary ? (
                    <DeltaChip changePct={summary.baselineChangePct} />
                  ) : null}
                </div>

                <ul
                  aria-label="Chart legend"
                  className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.68rem] text-muted"
                >
                  <li className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="size-1.5 rounded-full bg-[var(--chart-daily)]"
                    />
                    Daily
                  </li>
                  <li className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="h-0.5 w-4 rounded-full"
                      style={{ backgroundColor: definition.color }}
                    />
                    7-day average
                  </li>
                </ul>

                <div className="mt-2">
                  <WellnessTrendChart
                    series={item}
                    rangeStartMs={rangeStartMs}
                    rangeEndMs={rangeEndMs}
                    unitSystem={unitSystem}
                  />
                  <p className="sr-only">
                    {summarizeTrend(item, summary, unitSystem, range.from, range.to)}
                  </p>
                </div>
              </section>
            </Reveal>
          );
        })}
      </div>
    </section>
  );
}
