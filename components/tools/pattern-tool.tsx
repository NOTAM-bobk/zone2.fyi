"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { BarChart3 } from "lucide-react";
import { EmptyPanel } from "@/components/fitness/empty-panel";
import { SectionError } from "@/components/fitness/section-error";
import {
  BoxPlotLegend,
  PatternBoxPlot,
} from "@/components/tools/patterns/pattern-box-plot";
import {
  PatternHistogramChart,
  PatternTrendChart,
} from "@/components/tools/patterns/pattern-charts";
import {
  PatternGroupStats,
  PatternInsights,
  PatternStats,
} from "@/components/tools/patterns/pattern-summary";
import {
  PATTERN_RANGE_OPTIONS,
  type PatternRangeId,
} from "@/components/tools/patterns/pattern-utils";
import { buttonClassName } from "@/components/ui/button";
import { inputClassName } from "@/components/ui/secret-input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { useFitnessActivities } from "@/hooks/use-fitness-data";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { getFitnessRange } from "@/lib/fitness";
import {
  buildPatternGroups,
  buildPatternHistogram,
  buildPatternRows,
  buildPatternTrend,
  describePatternInsights,
  PATTERN_GROUP_OPTIONS,
  PATTERN_METRICS,
  summarizeBoxPlot,
  type PatternGroupId,
  type PatternMetricId,
} from "@/lib/pattern-analysis";
import { cn } from "@/lib/utils";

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
    () => (today && intervalsConnected ? getFitnessRange(rangeId, today) : null),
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
  const groupLabel = groupOption?.label ?? "Group";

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
        <PatternStats
          overall={overall}
          metricId={metricId}
          unitSystem={unitSystem}
        />
        <PatternInsights insights={insights} />

        <ChartCard
          headingId="pattern-box-heading"
          title={`${metricLabel} by ${groupLabel.toLowerCase()}`}
          subtitle="Distribution of each group. Boxes hold the middle half of sessions."
        >
          {groups.length > 0 ? (
            <>
              <div className="mb-3">
                <BoxPlotLegend />
              </div>
              <PatternBoxPlot
                groups={groups}
                metricId={metricId}
                unitSystem={unitSystem}
              />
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

        <PatternGroupStats
          groups={groups}
          metricId={metricId}
          unitSystem={unitSystem}
          groupLabel={groupLabel}
        />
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
