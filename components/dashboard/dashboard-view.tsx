"use client";

import { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  LayoutDashboard,
  Maximize2,
  Minimize2,
  Plus,
  RotateCcw,
  X,
} from "lucide-react";
import {
  ChartError,
  ChartLoading,
  FitnessFormChart,
  FeelLoadChart,
  PlannedActualChart,
  ProfileChart,
  RaceReportsChart,
  RecoveryChart,
  TimeInZonesChart,
  VolumeBySportChart,
} from "@/components/dashboard/dashboard-charts";
import { usePreferences } from "@/components/providers/preferences-provider";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { inputClassName } from "@/components/ui/secret-input";
import { useEventsRange } from "@/hooks/use-calendar-data";
import { useDashboardConfig } from "@/hooks/use-dashboard-config";
import {
  useActivityZones,
  useFitnessActivities,
  useWellnessRange,
} from "@/hooks/use-fitness-data";
import { useTodayKey } from "@/hooks/use-today-key";
import { useAthleteCurves } from "@/hooks/use-tools-data";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { addDays, MIN_DATE_KEY, type DateKey } from "@/lib/date-keys";
import {
  DASHBOARD_CHART_CATALOG,
  DASHBOARD_MAX_CHARTS,
  DASHBOARD_RANGE_OPTIONS,
  dashboardChartMeta,
  dashboardCurveSpec,
  previousPeriodRange,
  resolveDashboardRange,
  formatDashboardRangeLabel,
  type DashboardChart,
  type DashboardChartType,
  type DashboardRangeId,
  type DashboardRangeSelection,
} from "@/lib/dashboard";
import { PMC_PROJECTION_DEFAULT_DAYS } from "@/lib/fitness";
import { cn } from "@/lib/utils";

const EVENT_CHARTS: readonly DashboardChartType[] = [
  "fitness-form",
  "load-planned",
  "duration-planned",
  "distance-planned",
  "race-reports",
];

const ICON_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-lg text-muted outline-none transition-colors hover:bg-surface-container hover:text-on-surface focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-35";

function DashboardCard({
  chart,
  index,
  total,
  onMove,
  onRemove,
  onResize,
  children,
}: {
  chart: DashboardChart;
  index: number;
  total: number;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
  onResize: () => void;
  children: React.ReactNode;
}) {
  const meta = dashboardChartMeta(chart.type);
  const headingId = `dashboard-chart-${chart.id}`;
  const isFull = chart.size === "full";
  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "min-w-0 rounded-2xl surface-3d p-4 shadow-panel sm:p-6",
        isFull && "lg:col-span-2",
      )}
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1 basis-48">
          <h2
            id={headingId}
            className="display-title text-[1.2rem] leading-tight text-on-surface"
          >
            {meta.title}
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            {meta.description}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            className={ICON_BUTTON}
            onClick={() => onMove(-1)}
            disabled={index === 0}
            aria-label={`Move ${meta.title} up`}
            title="Move up"
          >
            <ArrowUp aria-hidden="true" className="size-4" />
          </button>
          <button
            type="button"
            className={ICON_BUTTON}
            onClick={() => onMove(1)}
            disabled={index === total - 1}
            aria-label={`Move ${meta.title} down`}
            title="Move down"
          >
            <ArrowDown aria-hidden="true" className="size-4" />
          </button>
          <button
            type="button"
            className={ICON_BUTTON}
            onClick={onResize}
            aria-label={`Make ${meta.title} ${isFull ? "half" : "full"} width`}
            title={isFull ? "Half width" : "Full width"}
          >
            {isFull ? (
              <Minimize2 aria-hidden="true" className="size-4" />
            ) : (
              <Maximize2 aria-hidden="true" className="size-4" />
            )}
          </button>
          <button
            type="button"
            className={ICON_BUTTON}
            onClick={onRemove}
            aria-label={`Remove ${meta.title}`}
            title="Remove chart"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>
      </div>
      {children}
    </section>
  );
}

/**
 * Customizable training dashboard. The chart list and layout live on this
 * device; every chart reads only data this account already has and shows a
 * short note when a source is missing.
 */
export function DashboardView({
  intervalsConnected = false,
  garminConnected = false,
}: {
  intervalsConnected?: boolean;
  garminConnected?: boolean;
  fitbitConnected?: boolean;
}) {
  const today = useTodayKey();
  const unitSystem = useUnitSystem();
  const { preferences } = usePreferences();
  const weekStartsOn = preferences.firstDayOfWeek;
  const {
    config,
    addChart,
    removeChart,
    moveChart,
    resizeChart,
    resetDashboard,
  } = useDashboardConfig();

  const [selection, setSelection] = useState<DashboardRangeSelection>({
    preset: "90d",
    from: null,
    to: null,
  });
  const [customFrom, setCustomFrom] = useState<DateKey>("");
  const [customTo, setCustomTo] = useState<DateKey>("");

  const range = useMemo(
    () => (today ? resolveDashboardRange(selection, today) : null),
    [selection, today],
  );
  const rangeLabel = range ? formatDashboardRangeLabel(range) : "";
  const previousRange = useMemo(
    () => (range ? previousPeriodRange(range) : null),
    [range],
  );
  const previousLabel = previousRange
    ? formatDashboardRangeLabel(previousRange)
    : null;

  const hasChart = useMemo(() => {
    const present = new Set(config.charts.map((chart) => chart.type));
    return (type: DashboardChartType) => present.has(type);
  }, [config.charts]);

  const needsActivities = hasChart("load-planned") || hasChart("duration-planned") ||
    hasChart("distance-planned") || hasChart("volume-by-sport") ||
    hasChart("feel-load") || hasChart("race-reports");
  const needsZones = hasChart("time-in-zones");
  const needsEvents = EVENT_CHARTS.some(hasChart);
  const curvesEnabled = intervalsConnected || garminConnected;
  const wantsPowerProfile = hasChart("power-profile");
  const wantsPaceProfile = hasChart("pace-profile");

  // Wellness needs 35 days before the range for the recovery baseline and a
  // clean run into the first visible PMC point.
  const wellnessFetchRange = useMemo(() => {
    if (!range) return null;
    const from = addDays(range.from, -35);
    return { from: from < MIN_DATE_KEY ? MIN_DATE_KEY : from, to: range.to };
  }, [range]);
  // Events run to the projection horizon so planned workouts ahead count.
  const eventsFetchRange = useMemo(() => {
    if (!range || !today) return null;
    return {
      from: range.from,
      to: addDays(today, PMC_PROJECTION_DEFAULT_DAYS),
    };
  }, [range, today]);

  const currentCurveSpec = useMemo(
    () => (range ? dashboardCurveSpec(range) : null),
    [range],
  );
  const previousCurveSpec = useMemo(
    () => (previousRange ? dashboardCurveSpec(previousRange) : null),
    [previousRange],
  );
  const powerSpecs = useMemo<readonly string[] | null>(() => {
    if (!curvesEnabled || !wantsPowerProfile || !currentCurveSpec) return null;
    return previousCurveSpec
      ? [currentCurveSpec, previousCurveSpec]
      : [currentCurveSpec];
  }, [curvesEnabled, currentCurveSpec, previousCurveSpec, wantsPowerProfile]);
  const paceSpecs = useMemo<readonly string[] | null>(() => {
    if (!curvesEnabled || !wantsPaceProfile || !currentCurveSpec) return null;
    return previousCurveSpec
      ? [currentCurveSpec, previousCurveSpec]
      : [currentCurveSpec];
  }, [curvesEnabled, currentCurveSpec, previousCurveSpec, wantsPaceProfile]);

  const activitiesQuery = useFitnessActivities(range, needsActivities);
  const wellnessQuery = useWellnessRange(wellnessFetchRange, hasChart("fitness-form") || hasChart("recovery") || hasChart("race-reports"));
  const zonesQuery = useActivityZones(range, needsZones);
  const eventsQuery = useEventsRange(eventsFetchRange, intervalsConnected && needsEvents);
  const powerQuery = useAthleteCurves("power", powerSpecs);
  const paceQuery = useAthleteCurves("pace", paceSpecs);

  const activities = activitiesQuery.data ?? [];
  const wellness = wellnessQuery.data ?? [];
  const zones = zonesQuery.data ?? [];
  const events = eventsQuery.data ?? [];

  const remainingCharts = DASHBOARD_CHART_CATALOG.filter(
    (item) => !config.charts.some((chart) => chart.type === item.type),
  );
  const atLimit = config.charts.length >= DASHBOARD_MAX_CHARTS;

  function handleRangeChange(next: DashboardRangeId) {
    if (next === "custom") {
      const fallback = today
        ? resolveDashboardRange({ preset: "90d" }, today)
        : null;
      const from = customFrom || fallback?.from || null;
      const to = customTo || fallback?.to || null;
      if (!customFrom && from) setCustomFrom(from);
      if (!customTo && to) setCustomTo(to);
      setSelection({ preset: "custom", from, to });
      return;
    }
    setSelection({ preset: next, from: null, to: null });
  }

  function handleCustomDateChange(which: "from" | "to", value: string) {
    const nextFrom = which === "from" ? value : customFrom;
    const nextTo = which === "to" ? value : customTo;
    if (which === "from") setCustomFrom(value);
    else setCustomTo(value);
    setSelection({ preset: "custom", from: nextFrom || null, to: nextTo || null });
  }

  const activitiesPending = needsActivities && activitiesQuery.isPending;
  const activitiesError = needsActivities && activitiesQuery.isError;
  const retryActivities = () => {
    if (needsActivities) void activitiesQuery.refetch();
  };
  const wellnessPending = hasChart("fitness-form") || hasChart("recovery") || hasChart("race-reports")
    ? wellnessQuery.isPending
    : false;
  const wellnessError = hasChart("fitness-form") || hasChart("recovery") || hasChart("race-reports")
    ? wellnessQuery.isError
    : false;
  const retryWellness = () => {
    void wellnessQuery.refetch();
  };
  const eventsPending = intervalsConnected && needsEvents && eventsQuery.isPending;
  const eventsError = intervalsConnected && needsEvents && eventsQuery.isError;
  const retryEvents = () => {
    if (intervalsConnected && needsEvents) void eventsQuery.refetch();
  };

  function renderChart(chart: DashboardChart) {
    switch (chart.type) {
      case "fitness-form":
        if (!range || !today) return <ChartLoading height={280} />;
        if (wellnessPending || eventsPending) return <ChartLoading height={280} />;
        if (wellnessError) return <ChartError onRetry={retryWellness} />;
        return (
          <FitnessFormChart
            wellness={wellness}
            events={events}
            range={range}
            today={today}
            eventsEnabled={intervalsConnected}
          />
        );
      case "load-planned":
      case "duration-planned":
      case "distance-planned": {
        if (!range) return <ChartLoading />;
        const metric =
          chart.type === "load-planned"
            ? "load"
            : chart.type === "duration-planned"
              ? "duration"
              : "distance";
        const pending = activitiesPending || eventsPending;
        const error = activitiesError || (intervalsConnected && needsEvents && eventsError);
        return (
          <PlannedActualChart
            metric={metric}
            activities={activities}
            events={events}
            range={range}
            unitSystem={unitSystem}
            weekStartsOn={weekStartsOn}
            eventsEnabled={intervalsConnected}
            pending={pending}
            error={error}
            onRetry={() => {
              retryActivities();
              retryEvents();
            }}
          />
        );
      }
      case "time-in-zones":
        if (!range) return <ChartLoading height={240} />;
        return (
          <TimeInZonesChart
            zones={zones}
            range={range}
            unitSystem={unitSystem}
            pending={needsZones && zonesQuery.isPending}
            error={needsZones && zonesQuery.isError}
            onRetry={() => void zonesQuery.refetch()}
          />
        );
      case "power-profile":
      case "pace-profile": {
        const kind = chart.type === "power-profile" ? "power" : "pace";
        const query = kind === "power" ? powerQuery : paceQuery;
        return (
          <ProfileChart
            kind={kind}
            current={query.data?.[0]?.points ?? []}
            previous={previousCurveSpec ? (query.data?.[1]?.points ?? []) : []}
            previousLabel={previousCurveSpec ? previousLabel : null}
            rangeLabel={rangeLabel}
            pending={Boolean((kind === "power" ? powerSpecs : paceSpecs) && query.isPending)}
            error={Boolean((kind === "power" ? powerSpecs : paceSpecs) && query.isError)}
            curvesEnabled={curvesEnabled}
            onRetry={() => void query.refetch()}
          />
        );
      }
      case "volume-by-sport":
        if (!range) return <ChartLoading />;
        return (
          <VolumeBySportChart
            activities={activities}
            range={range}
            weekStartsOn={weekStartsOn}
            pending={activitiesPending}
            error={activitiesError}
            onRetry={retryActivities}
          />
        );
      case "feel-load":
        if (!range) return <ChartLoading />;
        return (
          <FeelLoadChart
            activities={activities}
            range={range}
            pending={activitiesPending}
            error={activitiesError}
            onRetry={retryActivities}
          />
        );
      case "recovery":
        if (!range) return <ChartLoading height={260} />;
        return (
          <RecoveryChart
            wellness={wellness}
            range={range}
            pending={wellnessPending}
            error={wellnessError}
            onRetry={retryWellness}
          />
        );
      case "race-reports":
        if (!range || !today) return <ChartLoading height={160} />;
        return (
          <RaceReportsChart
            events={events}
            activities={activities}
            wellness={wellness}
            range={range}
            today={today}
            unitSystem={unitSystem}
            eventsEnabled={intervalsConnected}
            pending={activitiesPending || wellnessPending || eventsPending}
            error={activitiesError || wellnessError || eventsError}
            onRetry={() => {
              retryActivities();
              retryWellness();
              retryEvents();
            }}
          />
        );
    }
  }

  return (
    <div className="min-w-0 space-y-4 sm:space-y-6">
      <header className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted">
              Training
            </p>
            <h1 className="display-title mt-1 text-[1.75rem] leading-tight text-on-surface">
              Dashboard
            </h1>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
              Build your own view of training load, zones, profiles, recovery,
              and races. Charts save to your account.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="min-w-0">
              <span className="sr-only">Add chart</span>
              <select
                className={cn(inputClassName, "h-9 w-[10.5rem] py-1 text-sm")}
                value=""
                disabled={atLimit || remainingCharts.length === 0}
                onChange={(event) => {
                  const next = event.target.value as DashboardChartType | "";
                  if (next && !atLimit) addChart(next);
                }}
              >
                <option value="">
                  {atLimit
                    ? "Chart limit reached"
                    : remainingCharts.length === 0
                      ? "All charts added"
                      : "Add chart…"}
                </option>
                {remainingCharts.map((item) => (
                  <option key={item.type} value={item.type}>
                    {item.title}
                  </option>
                ))}
              </select>
            </label>
            <Button variant="outline" size="sm" onClick={resetDashboard}>
              <RotateCcw aria-hidden="true" className="size-3.5" />
              Reset
            </Button>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-3 border-t border-outline pt-4">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="min-w-0 w-full sm:w-auto">
              <span id="dashboard-range-label" className="sr-only">
                Date range
              </span>
              <SegmentedControl<DashboardRangeId>
                name="dashboard-range"
                value={selection.preset}
                options={DASHBOARD_RANGE_OPTIONS.map((option) => ({
                  value: option.value,
                  label: option.label,
                }))}
                onChange={handleRangeChange}
                labelledBy="dashboard-range-label"
              />
            </div>
            <p className="text-xs text-muted">
              Showing {rangeLabel || "—"}
            </p>
          </div>
          {selection.preset === "custom" ? (
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-0">
                <span className="mb-1 block text-xs text-muted">From</span>
                <input
                  type="date"
                  className={cn(inputClassName, "h-9 w-[9.5rem] py-1 text-sm")}
                  value={customFrom}
                  max={customTo || today || undefined}
                  onChange={(event) =>
                    handleCustomDateChange("from", event.target.value)
                  }
                />
              </label>
              <label className="min-w-0">
                <span className="mb-1 block text-xs text-muted">To</span>
                <input
                  type="date"
                  className={cn(inputClassName, "h-9 w-[9.5rem] py-1 text-sm")}
                  value={customTo}
                  min={customFrom || undefined}
                  max={today || undefined}
                  onChange={(event) =>
                    handleCustomDateChange("to", event.target.value)
                  }
                />
              </label>
            </div>
          ) : null}
        </div>
      </header>

      {config.charts.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl surface-3d px-4 py-10 text-center shadow-panel">
          <span className="grid size-11 place-items-center rounded-2xl bg-surface-container text-muted">
            <LayoutDashboard aria-hidden="true" className="size-5" />
          </span>
          <div>
            <h2 className="display-title text-[1.2rem] text-on-surface">
              Your dashboard is empty
            </h2>
            <p className="mt-1 max-w-md text-sm leading-relaxed text-muted">
              Pick a chart from the Add chart menu above. You can add up to{" "}
              {DASHBOARD_MAX_CHARTS} charts and resize, reorder, or remove them
              at any time.
            </p>
          </div>
          {remainingCharts.length > 0 ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => addChart(remainingCharts[0]!.type)}
            >
              <Plus aria-hidden="true" className="size-4" />
              Add {remainingCharts[0]!.title}
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
          {config.charts.map((chart, index) => (
            <DashboardCard
              key={chart.id}
              chart={chart}
              index={index}
              total={config.charts.length}
              onMove={(direction) => moveChart(chart.id, direction)}
              onRemove={() => removeChart(chart.id)}
              onResize={() =>
                resizeChart(chart.id, chart.size === "full" ? "half" : "full")
              }
            >
              {renderChart(chart)}
            </DashboardCard>
          ))}
        </div>
      )}
    </div>
  );
}
