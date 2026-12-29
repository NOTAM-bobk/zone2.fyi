"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowUpRight,
  HeartPulse,
  Target,
  TrendingUp,
} from "lucide-react";
import { PageHeading } from "@/components/app/page-heading";
import { ActivityZones } from "@/components/activities/activity-zones";
import { EmptyPanel } from "@/components/fitness/empty-panel";
import { FeelRecoveryInsights } from "@/components/fitness/feel-recovery-insights";
import {
  FitnessTabs,
  type FitnessTabId,
} from "@/components/fitness/fitness-tabs";
import { HealthSection } from "@/components/fitness/health-view";
import { IntensityMixCard } from "@/components/fitness/intensity-mix";
import { LifetimeTotals } from "@/components/fitness/lifetime-totals";
import { PeerComparisonSection } from "@/components/fitness/peer-comparison";
import { PersonalRecordsSection } from "@/components/fitness/personal-records";
import { PmcChart } from "@/components/fitness/pmc-chart";
import {
  FORM_TONE_CLASS,
  RAMP_TONE_CLASS,
} from "@/components/fitness/metric-tones";
import { RaceProjection } from "@/components/fitness/race-projection";
import { WorkloadRatioChart } from "@/components/fitness/workload-ratio-chart";
import { ProgressionSection } from "@/components/fitness/progression-section";
import { SectionError } from "@/components/fitness/section-error";
import {
  AdaptiveTips,
  FitnessInsights,
} from "@/components/fitness/training-insights";
import {
  SPORT_COLOR_VAR,
  VolumeChart,
} from "@/components/fitness/volume-chart";
import { WellnessSection } from "@/components/fitness/wellness-view";
import {
  GarminRecentActivities,
  GarminRecoverySection,
} from "@/components/garmin/insights-view";
import { usePreferences } from "@/components/providers/preferences-provider";
import { AnimatedValue } from "@/components/ui/animated-value";
import { buttonClassName } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { StatHelp } from "@/components/ui/stat-help";
import { useActivityFilesOverview } from "@/hooks/use-activity-files";
import {
  useActivityZones,
  useFitnessActivities,
  useWellnessRange,
} from "@/hooks/use-fitness-data";
import { usePeerContribution } from "@/hooks/use-peer-contribution";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { MascotBadge } from "@/components/ui/mascot";
import { dailyFitnessWellnessDays } from "@/lib/activity-files/fitness";
import { formatDateRange, formatDayShort } from "@/lib/calendar-format";
import type { DateRange } from "@/lib/calendar";
import {
  addDays,
  dateKeyToUtcMs,
  MIN_DATE_KEY,
  startOfWeekKey,
} from "@/lib/date-keys";
import {
  aggregateZoneSets,
  buildPmcProjection,
  buildPmcSeries,
  buildVolumeSeries,
  buildVolumeTrend,
  buildWeeklyLoadProgress,
  buildWeeklyLoadTargets,
  buildWorkloadRatioSeries,
  describeForm,
  describeRampRate,
  describeWorkloadRatio,
  FITNESS_RANGE_OPTIONS,
  formatOneDecimal,
  formatSigned,
  formatVolumeValue,
  getFitnessRange,
  getLatestPmc,
  getPmcAnchor,
  getProjectionRaces,
  hasWellnessLoad,
  needsUploadedFitness,
  PMC_PROJECTION_DEFAULT_DAYS,
  PMC_RACE_LOOKAHEAD_DAYS,
  resolveFitnessSource,
  shouldDrawPmcFormBars,
  VOLUME_GRANULARITY_OPTIONS,
  VOLUME_METRIC_OPTIONS,
  type FitnessRangeId,
  type PmcPoint,
  type PmcProjection,
  type VolumeBucket,
  type VolumeGranularity,
  type VolumeMetric,
  type WeeklyLoadTone,
  type WorkloadRatioPoint,
} from "@/lib/fitness";
import { useEventsRange } from "@/hooks/use-calendar-data";
import {
  buildAdaptiveTips,
  buildFitnessInsights,
  buildTrainingSnapshot,
  getTrainingFetchRange,
} from "@/lib/insights";
import {
  buildPersonalRecords,
  prSeasonStart,
  type PrSeasonId,
} from "@/lib/fitness-prs";
import {
  RACE_RECENT_WINDOW_DAYS,
  raceProjectionDefaults,
} from "@/lib/race-projection";
import { HEALTH_LOOKBACK_DAYS } from "@/lib/health";
import { buildLifetimeTotals } from "@/lib/lifetime";
import {
  buildMonotonySummary,
  describeMonotony,
  monotonyStatusLabel,
  type MonotonyStatus,
} from "@/lib/load-balance";
import { SPORT_GROUPS } from "@/lib/sports";
import type { UnitSystem } from "@/lib/units";
import { saveFitnessOfflineSnapshot } from "@/lib/offline-snapshot";
import type { GarminRangeId } from "@/lib/garmin/types";
import { buildWellnessSeries } from "@/lib/wellness";
import { mainSportGroup } from "@/lib/training-profile";
import { cn } from "@/lib/utils";

const MONOTONY_TONE_CLASS: Record<MonotonyStatus, string> = {
  none: "bg-surface-container text-muted",
  varied: "bg-secondary-container text-on-secondary-container",
  watch: "bg-[var(--zone-4)]/18 text-[var(--zone-4)]",
  high: "bg-[var(--zone-6)]/15 text-[var(--zone-6)]",
};

const WORKLOAD_TONE_CLASS: Record<"good" | "watch" | "neutral", string> = {
  good: "text-[var(--chart-form-positive)]",
  watch: "text-[var(--chart-form-negative)]",
  neutral: "text-muted",
};

const LOAD_TARGET_TONE_CLASS: Record<WeeklyLoadTone, string> = {
  none: "bg-surface-container text-muted",
  "on-track": "bg-secondary-container text-on-secondary-container",
  met: "bg-secondary-container text-on-secondary-container",
  behind: "bg-error-container text-on-error-container",
};

const LOAD_TARGET_LABEL: Record<WeeklyLoadTone, string> = {
  none: "No target",
  "on-track": "On track",
  met: "Target met",
  behind: "Behind",
};

const LOAD_TARGET_BAR_COLOR: Record<WeeklyLoadTone, string> = {
  none: "var(--outline-strong)",
  "on-track": "var(--chart-ctl)",
  met: "var(--chart-form-positive)",
  behind: "var(--chart-form-negative)",
};

function MetricCard({
  label,
  value,
  hint,
  help,
  status,
  statusClass,
}: {
  label: string;
  value: string;
  hint: string;
  help?: string;
  status?: string;
  statusClass?: string;
}) {
  return (
    <div className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel transition-[transform,border-color] duration-200 ease-out hover:-translate-y-0.5 hover:border-outline-strong">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <p className="text-xs font-medium text-muted">{label}</p>
          {help ? <StatHelp label={label}>{help}</StatHelp> : null}
        </div>
        {status ? (
          <span
            className={cn(
              "rounded-md px-1.5 py-1 text-[0.65rem] font-medium leading-none",
              statusClass,
            )}
          >
            {status}
          </span>
        ) : null}
      </div>
      <AnimatedValue
        text={value}
        className="display-number mt-2 block text-[clamp(1.65rem,5vw,2.1rem)] leading-none text-on-surface"
      />
      <p className="tnum mt-1.5 text-xs font-medium text-muted">{hint}</p>
    </div>
  );
}

function SummarySkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading fitness and wellness"
      className="space-y-6 sm:space-y-8"
    >
      <span className="sr-only">Loading fitness and wellness data...</span>
      <div aria-hidden="true" className="space-y-6 sm:space-y-8">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-40" rounded="2xl" />
          ))}
        </div>
        <div className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6">
          <Skeleton className="h-5 w-48" rounded="md" />
          <Skeleton className="mt-2 h-3 w-72 max-w-full" rounded="md" />
          <Skeleton className="mt-5 h-[300px] w-full" rounded="2xl" />
        </div>
      </div>
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="space-y-6 sm:space-y-8">
      <div>
        <Skeleton className="h-8 w-56" rounded="md" />
        <Skeleton className="mt-2.5 h-4 w-72 max-w-full" rounded="md" />
      </div>
      <SummarySkeleton />
      <div
        aria-hidden="true"
        className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
      >
        <Skeleton className="h-5 w-40" rounded="md" />
        <Skeleton className="mt-2 h-3 w-64 max-w-full" rounded="md" />
        <Skeleton className="mt-5 h-[280px] w-full" rounded="2xl" />
      </div>
    </div>
  );
}

function summarizePmc(
  points: readonly PmcPoint[],
  summary: ReturnType<typeof getLatestPmc>,
  projection: PmcProjection | null = null,
  race: { date: string; name: string } | null = null,
): string {
  if (points.length === 0) return "No fitness data in this range.";
  const first = points[0];
  const last = points[points.length - 1];
  const parts = [
    `Performance management chart with ${points.length} points.`,
  ];
  if (first && last && first.ctl !== null && last.ctl !== null) {
    parts.push(
      `Fitness moved from ${first.ctl.toFixed(1)} to ${last.ctl.toFixed(1)}.`,
    );
  }
  if (last && last.atl !== null) {
    parts.push(`Fatigue is ${last.atl.toFixed(1)}.`);
  }
  if (last && last.form !== null) {
    parts.push(`Form is ${formatSigned(last.form)}.`);
  }
  const lastProjected = projection?.points[projection.points.length - 1];
  if (lastProjected) {
    const projected = `fitness ${lastProjected.ctl.toFixed(1)}, fatigue ${lastProjected.atl.toFixed(1)}, form ${formatSigned(lastProjected.form)}`;
    parts.push(
      race
        ? `Projected on ${race.name}, ${formatDayShort(race.date, true)}: ${projected}.`
        : `Projected for ${formatDayShort(lastProjected.date, true)}: ${projected}.`,
    );
  }
  if (summary) {
    parts.push(`Latest values are from ${formatDayShort(summary.date, true)}.`);
  }
  return parts.join(" ");
}

function summarizeVolume(
  buckets: readonly VolumeBucket[],
  granularity: VolumeGranularity,
  metric: VolumeMetric,
  total: number,
  unitSystem: UnitSystem,
): string {
  let top: VolumeBucket | null = null;
  for (const bucket of buckets) {
    if (!top || bucket.total > top.total) top = bucket;
  }
  const parts = [
    `Training volume chart with ${buckets.length} ${
      granularity === "week" ? "weekly" : "monthly"
    } bars stacked by sport.`,
    `Total ${formatVolumeValue(metric, total, unitSystem)}.`,
  ];
  if (top && top.total > 0) {
    parts.push(
      `Highest bar: ${top.fullLabel}, ${formatVolumeValue(
        metric,
        top.total,
        unitSystem,
      )}.`,
    );
  }
  return parts.join(" ");
}

function summarizeWorkload(
  points: readonly WorkloadRatioPoint[],
  latest: WorkloadRatioPoint | null,
): string {
  if (points.length === 0) return "No training load in this range.";
  const parts = [
    `Load balance chart with ${points.length} points comparing 7-day load with the 4-week weekly average.`,
  ];
  if (latest && latest.ratio !== null) {
    parts.push(
      `Latest ratio is ${latest.ratio.toFixed(2)} times the 4-week average.`,
    );
    const state = describeWorkloadRatio(latest.ratio);
    if (state) parts.push(`${state.label}.`);
  }
  return parts.join(" ");
}

export function FitnessView({
  intervalsConnected = true,
  garminConnected = false,
  fitbitConnected = false,
  corosConnected = false,
  wearableConnected = false,
  filesOnly = false,
  demo = false,
}: {
  intervalsConnected?: boolean;
  garminConnected?: boolean;
  fitbitConnected?: boolean;
  corosConnected?: boolean;
  /** Polar, Suunto, Withings, Oura, or WHOOP is connected. */
  wearableConnected?: boolean;
  /** No wearable connection: fitness and form come from uploaded files. */
  filesOnly?: boolean;
  /** Demo sessions show sample peers; real sessions never send data. */
  demo?: boolean;
}) {
  const today = useTodayKey();
  const unitSystem = useUnitSystem();
  const { preferences } = usePreferences();
  // Fitbit and COROS record no training load in this app, so a session with
  // only those connections opens on the wellness charts, which their data
  // fills right away.
  const wellnessOnly = fitbitConnected || corosConnected || wearableConnected;
  const [tab, setTab] = useState<FitnessTabId>(() =>
    !intervalsConnected && !garminConnected && wellnessOnly
      ? "wellness"
      : "fitness",
  );
  const [rangeId, setRangeId] = useState<FitnessRangeId>("3m");
  const [garminRangeId, setGarminRangeId] = useState<GarminRangeId>("14d");
  const [volumeMetric, setVolumeMetric] = useState<VolumeMetric>("time");
  const [volumeGranularity, setVolumeGranularity] =
    useState<VolumeGranularity>("week");
  const [projectionRaceId, setProjectionRaceId] = useState<string | null>(null);
  const [prSeason, setPrSeason] = useState<PrSeasonId>("all");

  const range = useMemo(
    () => (today ? getFitnessRange(rangeId, today) : null),
    [rangeId, today],
  );
  // The fetch covers the selected charts, the fixed 5-week insight windows,
  // and enough history before the range start for the Health history's 4-week
  // baseline, so tips and grades stay accurate across the whole range.
  const trainingFetchRange = useMemo(() => {
    if (!today || !range) return null;
    const base = getTrainingFetchRange(range, today);
    const healthFrom = addDays(range.from, -HEALTH_LOOKBACK_DAYS);
    const from = healthFrom < base.from ? healthFrom : base.from;
    return { from: from < MIN_DATE_KEY ? MIN_DATE_KEY : from, to: base.to };
  }, [range, today]);
  // Activities reach 27 days before the range so the load balance ratio has
  // a full 4-week window from the first visible day.
  const activityFetchRange = useMemo<DateRange | null>(() => {
    if (!today || !range) return null;
    const from = addDays(range.from, -27);
    return {
      from: from < MIN_DATE_KEY ? MIN_DATE_KEY : from,
      to: range.to,
    };
  }, [range, today]);
  const allTimeRange = useMemo<DateRange | null>(
    () => (today ? { from: MIN_DATE_KEY, to: today } : null),
    [today],
  );

  // Fitbit-only sessions open on the Wellness tab, which needs wellness days
  // only. Workout, zone, and lifetime queries wait until the tab that shows
  // them is open, so the first load does not read the same days twice. Zone
  // summaries use the activity range; the chart still totals the visible
  // range only.
  const showActivityQueries =
    !filesOnly && (tab === "fitness" || tab === "volume");
  const showVolumeQueries = !filesOnly && tab === "volume";
  // Race time projection on the Fitness tab needs the athlete's best
  // sessions, which come from the all-time activity list.
  const showProjectionQueries =
    !filesOnly && tab === "fitness" && intervalsConnected;
  const wellnessQuery = useWellnessRange(trainingFetchRange, !filesOnly);
  const activitiesQuery = useFitnessActivities(
    activityFetchRange,
    showActivityQueries,
  );
  const zonesQuery = useActivityZones(activityFetchRange, showVolumeQueries);
  const lifetimeActivitiesQuery = useFitnessActivities(
    allTimeRange,
    showVolumeQueries || showProjectionQueries,
  );
  const lifetimeWellnessQuery = useWellnessRange(allTimeRange, showVolumeQueries);
  // Keep the athlete's peer comparison rows in step with their answers and
  // best times when the Volume tab loads all-time activities.
  usePeerContribution({
    activities: lifetimeActivitiesQuery.data ?? [],
    ready: lifetimeActivitiesQuery.isSuccess,
    enabled: showVolumeQueries && !demo,
    today,
  });

  // Uploaded activity files carry daily fitness scores. Use them for the PMC,
  // fitness cards, and ramp rate when provider wellness data has no CTL/ATL
  // (Fitbit, upload-only accounts, or wellness records without load).
  // intervals.icu and Garmin CTL/ATL stay first when they are present.
  const providerHasLoad = useMemo(
    () => hasWellnessLoad(wellnessQuery.data ?? []),
    [wellnessQuery.data],
  );
  const wantsUploadedFitness = needsUploadedFitness({
    filesOnly,
    providerHasLoad,
    providerPending: wellnessQuery.isPending,
    providerFailed: wellnessQuery.isError,
  });
  const activityFilesQuery = useActivityFilesOverview(wantsUploadedFitness);
  const uploadedWellness = useMemo(
    () => dailyFitnessWellnessDays(activityFilesQuery.data?.daily ?? []),
    [activityFilesQuery.data],
  );
  const fitnessSource = resolveFitnessSource({
    filesOnly,
    wantsUploaded: wantsUploadedFitness,
    providerPending: wellnessQuery.isPending,
    providerFailed: wellnessQuery.isError,
    uploadsPending: activityFilesQuery.isPending,
    uploadsFailed: activityFilesQuery.isError,
    uploadCount: uploadedWellness.length,
  });
  const usingUploadedFitness = fitnessSource.usingUploaded;
  const pmcRecords = useMemo(
    () =>
      usingUploadedFitness ? uploadedWellness : (wellnessQuery.data ?? []),
    [uploadedWellness, usingUploadedFitness, wellnessQuery.data],
  );
  const fitnessPending = fitnessSource.pending;
  const fitnessErrorSource = fitnessSource.errorSource;
  const fitnessError =
    fitnessErrorSource === "provider"
      ? (wellnessQuery.error ?? null)
      : fitnessErrorSource === "files"
        ? (activityFilesQuery.error ?? null)
        : null;

  const weekStartsOn = preferences.firstDayOfWeek;
  // Weekly targets need events from the first chart week through the end of
  // next week. Race projections look up to six months ahead.
  const eventsRange = useMemo<DateRange | null>(() => {
    if (!today || !range) return null;
    const currentWeek = startOfWeekKey(today, weekStartsOn);
    const from =
      range.from <= MIN_DATE_KEY
        ? addDays(currentWeek, -182)
        : startOfWeekKey(range.from, weekStartsOn);
    return {
      from: from > currentWeek ? currentWeek : from,
      to: addDays(today, PMC_RACE_LOOKAHEAD_DAYS),
    };
  }, [range, today, weekStartsOn]);
  const eventsQuery = useEventsRange(eventsRange, intervalsConnected);
  const weeklyLoadTargets = useMemo(
    () => buildWeeklyLoadTargets(eventsQuery.data ?? [], weekStartsOn),
    [eventsQuery.data, weekStartsOn],
  );
  const thisWeekStart = today ? startOfWeekKey(today, weekStartsOn) : null;
  const thisWeekLoad = useMemo(
    () =>
      thisWeekStart && today
        ? buildWeeklyLoadProgress(
            eventsQuery.data ?? [],
            activitiesQuery.data ?? [],
            thisWeekStart,
            today,
            weekStartsOn,
          )
        : null,
    [
      activitiesQuery.data,
      eventsQuery.data,
      thisWeekStart,
      today,
      weekStartsOn,
    ],
  );
  const nextWeekLoad = useMemo(
    () =>
      thisWeekStart && today
        ? buildWeeklyLoadProgress(
            eventsQuery.data ?? [],
            [],
            addDays(thisWeekStart, 7),
            today,
            weekStartsOn,
          )
        : null,
    [eventsQuery.data, thisWeekStart, today, weekStartsOn],
  );

  const pmcPoints = useMemo(
    () => (range ? buildPmcSeries(pmcRecords, range) : []),
    [pmcRecords, range],
  );
  const pmcSummary = useMemo(
    () => (today ? getLatestPmc(pmcRecords, today) : null),
    [pmcRecords, today],
  );
  const pmcAnchor = useMemo(
    () => (today ? getPmcAnchor(pmcRecords, today) : null),
    [pmcRecords, today],
  );
  const projectionRaces = useMemo(
    () =>
      today
        ? getProjectionRaces(
            eventsQuery.data ?? [],
            today,
            PMC_RACE_LOOKAHEAD_DAYS,
          )
        : [],
    [eventsQuery.data, today],
  );
  const selectedProjectionRace = useMemo(
    () =>
      projectionRaces.find((race) => race.id === projectionRaceId) ??
      projectionRaces[0] ??
      null,
    [projectionRaceId, projectionRaces],
  );
  // Projections use planned load from intervals.icu calendar events, so they
  // stay off when those events are not available.
  const projection = useMemo(() => {
    // Planned-load projections need provider CTL/ATL history; uploaded-file
    // estimates do not project forward.
    if (!today || !intervalsConnected || !pmcAnchor || usingUploadedFitness) {
      return null;
    }
    if (!eventsQuery.data) return null;
    const horizonEnd = selectedProjectionRace
      ? selectedProjectionRace.date
      : addDays(today, PMC_PROJECTION_DEFAULT_DAYS);
    return buildPmcProjection({
      anchor: pmcAnchor,
      wellness: wellnessQuery.data ?? [],
      events: eventsQuery.data,
      horizonEnd,
      includeHorizonLoad: selectedProjectionRace === null,
    });
  }, [
    eventsQuery.data,
    intervalsConnected,
    pmcAnchor,
    selectedProjectionRace,
    today,
    usingUploadedFitness,
    wellnessQuery.data,
  ]);

  useEffect(() => {
    if (!preferences.offlineSnapshot || !today) return;
    if (fitnessPending || fitnessError) return;
    void saveFitnessOfflineSnapshot(pmcSummary);
  }, [
    fitnessError,
    fitnessPending,
    pmcSummary,
    preferences.offlineSnapshot,
    today,
  ]);
  const wellnessSeries = useMemo(
    () =>
      range
        ? buildWellnessSeries(wellnessQuery.data ?? [], range, unitSystem)
        : [],
    [range, unitSystem, wellnessQuery.data],
  );
  const snapshot = useMemo(
    () =>
      today
        ? buildTrainingSnapshot({
            today,
            wellness: wellnessQuery.data ?? [],
            activities: activitiesQuery.data ?? [],
          })
        : null,
    [activitiesQuery.data, today, wellnessQuery.data],
  );
  const insights = useMemo(
    () => (snapshot ? buildFitnessInsights(snapshot, unitSystem) : []),
    [snapshot, unitSystem],
  );
  const workloadPoints = useMemo(
    () =>
      range ? buildWorkloadRatioSeries(activitiesQuery.data ?? [], range) : [],
    [activitiesQuery.data, range],
  );
  const monotony = useMemo(
    () =>
      today ? buildMonotonySummary(activitiesQuery.data ?? [], today) : null,
    [activitiesQuery.data, today],
  );
  const lifetime = useMemo(
    () =>
      today
        ? buildLifetimeTotals({
            activities: lifetimeActivitiesQuery.data ?? [],
            wellness: lifetimeWellnessQuery.data ?? [],
            today,
            weekStartsOn: preferences.firstDayOfWeek,
          })
        : null,
    [
      lifetimeActivitiesQuery.data,
      lifetimeWellnessQuery.data,
      preferences.firstDayOfWeek,
      today,
    ],
  );
  const personalRecords = useMemo(
    () =>
      buildPersonalRecords(
        lifetimeActivitiesQuery.data ?? [],
        today
          ? { from: prSeasonStart(prSeason, today), to: today }
          : {},
      ),
    [lifetimeActivitiesQuery.data, prSeason, today],
  );
  // Best sessions for the race time projection: recent first, all time as a
  // fallback. Both ignore the PR season picker above.
  const projectionAllTimeRecords = useMemo(
    () =>
      buildPersonalRecords(
        lifetimeActivitiesQuery.data ?? [],
        today ? { to: today } : {},
      ),
    [lifetimeActivitiesQuery.data, today],
  );
  const projectionRecentRecords = useMemo(
    () =>
      buildPersonalRecords(
        lifetimeActivitiesQuery.data ?? [],
        today
          ? { from: addDays(today, -(RACE_RECENT_WINDOW_DAYS - 1)), to: today }
          : {},
      ),
    [lifetimeActivitiesQuery.data, today],
  );
  const projectionDefaults = useMemo(
    () => raceProjectionDefaults(preferences.trainingProfile),
    [preferences.trainingProfile],
  );
  const tips = useMemo(
    () => (snapshot ? buildAdaptiveTips(snapshot) : []),
    [snapshot],
  );
  const volumeSeries = useMemo(
    () =>
      range
        ? buildVolumeSeries(
            activitiesQuery.data ?? [],
            range,
            volumeGranularity,
            preferences.firstDayOfWeek,
            volumeMetric,
          )
        : null,
    [
      activitiesQuery.data,
      preferences.firstDayOfWeek,
      range,
      volumeGranularity,
      volumeMetric,
    ],
  );
  const volumeTrend = useMemo(
    () => (volumeSeries ? buildVolumeTrend(volumeSeries) : null),
    [volumeSeries],
  );
  const zoneSets = useMemo(
    () =>
      range ? aggregateZoneSets(zonesQuery.data ?? [], range) : [],
    [range, zonesQuery.data],
  );

  if (!today || !range) {
    return <PageSkeleton />;
  }

  const todayMs = dateKeyToUtcMs(today);
  const pmcRangeStartMs =
    range.from === MIN_DATE_KEY && pmcPoints.length > 0
      ? (pmcPoints[0]?.timeMs ?? todayMs)
      : dateKeyToUtcMs(range.from);

  const formState = describeForm(pmcSummary?.form ?? null);
  const rampState = describeRampRate(pmcSummary?.rampRate ?? null);
  const hasFitnessData = pmcSummary !== null || pmcPoints.length > 0;
  const hasWellnessSeries = wellnessSeries.some(
    (item) => item.latest !== null,
  );
  const formBars = shouldDrawPmcFormBars(pmcPoints.length);
  const hasProjection = Boolean(
    projection && projection.points.length > 0,
  );
  const projectionRaceMarker =
    projection && selectedProjectionRace
      ? {
          date: selectedProjectionRace.date,
          name: selectedProjectionRace.name,
        }
      : null;
  const hasVolume = Boolean(volumeSeries && volumeSeries.total > 0);
  const showLoadTargetLine = Boolean(
    volumeSeries &&
      volumeSeries.granularity === "week" &&
      volumeMetric === "load" &&
      volumeSeries.buckets.some(
        (bucket) => (weeklyLoadTargets.get(bucket.key)?.plannedLoad ?? 0) > 0,
      ),
  );
  const hasZones = zoneSets.length > 0;
  const workloadLatest =
    workloadPoints.length > 0
      ? (workloadPoints[workloadPoints.length - 1] ?? null)
      : null;
  const workloadState = describeWorkloadRatio(workloadLatest?.ratio ?? null);
  const lifetimePending =
    lifetimeActivitiesQuery.isPending || lifetimeWellnessQuery.isPending;
  const lifetimeError = lifetimeActivitiesQuery.isError
    ? lifetimeActivitiesQuery.error
    : lifetimeWellnessQuery.isError
      ? lifetimeWellnessQuery.error
      : null;
  const lifetimeRetrying =
    lifetimeActivitiesQuery.isFetching || lifetimeWellnessQuery.isFetching;
  const retryLifetime = () => {
    if (lifetimeActivitiesQuery.isError) void lifetimeActivitiesQuery.refetch();
    if (lifetimeWellnessQuery.isError) void lifetimeWellnessQuery.refetch();
  };

  return (
    <div className="space-y-6 sm:space-y-8">
      {filesOnly ? <PageHeading title="Fitness & wellness" /> : null}
      <header className="flex flex-wrap items-center gap-2 sm:gap-3">
        {!filesOnly ? <FitnessTabs tab={tab} onTabChange={setTab} /> : null}
        <div className="flex min-w-0 items-center">
          <span id="fitness-range-label" className="sr-only">
            Date range
          </span>
          <SegmentedControl
            name="fitness-range"
            value={rangeId}
            options={FITNESS_RANGE_OPTIONS}
            onChange={setRangeId}
            labelledBy="fitness-range-label"
          />
        </div>
        <MascotBadge
          pose="run"
          size={52}
          className="ml-auto hidden shrink-0 lg:inline-grid"
        />
      </header>

      {fitnessPending ? (
        <SummarySkeleton />
      ) : fitnessError ? (
        <section
          aria-label="Fitness data error"
          className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
        >
          <SectionError
            title={
              fitnessErrorSource === "files"
                ? "Fitness data could not load"
                : "Fitness and wellness data could not load"
            }
            error={fitnessError}
            onRetry={() => {
              if (fitnessErrorSource === "provider") {
                void wellnessQuery.refetch();
              } else {
                void activityFilesQuery.refetch();
              }
            }}
            isRetrying={
              fitnessErrorSource === "provider"
                ? wellnessQuery.isFetching
                : activityFilesQuery.isFetching
            }
          />
        </section>
      ) : (
        <div
          key={tab}
          id={filesOnly ? undefined : `fitness-panel-${tab}`}
          role={filesOnly ? undefined : "tabpanel"}
          aria-labelledby={filesOnly ? undefined : `fitness-tab-${tab}`}
          tabIndex={filesOnly ? undefined : 0}
          className="row-enter space-y-6 focus-visible:outline-none sm:space-y-8"
        >
          {tab === "fitness" ? (
            <>
            {!hasFitnessData ? (
            <>
              <section
                aria-label="No fitness data"
                className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
              >
                <EmptyPanel
                  pose="stretch"
                  icon={TrendingUp}
                  title={
                    filesOnly
                      ? activityFilesQuery.data?.available === false
                        ? "Fitness data is not available"
                        : "No uploaded activity files yet"
                      : "No fitness data yet"
                  }
                  body={
                    filesOnly
                      ? activityFilesQuery.data?.available === false
                        ? activityFilesQuery.data.message
                        : "Upload an activity file to see fitness and form from its training load."
                      : garminConnected
                        ? "Finish Garmin activities with training load to see fitness and form."
                        : fitbitConnected && !intervalsConnected
                          ? "Fitbit does not record training load, so fitness and form are not shown. Your workouts are on the Volume tab, and sleep, heart rate, and steps are on the Wellness tab."
                          : corosConnected && !intervalsConnected
                            ? "COROS training load is not imported yet, so fitness and form are not shown. Your workouts are on the Volume tab, and sleep, heart rate, and steps are on the Wellness tab."
                            : wearableConnected && !intervalsConnected
                              ? "Your wearable does not record training load here, so fitness and form are not shown. Your workouts are on the Volume tab, and wellness data is on the Wellness tab."
                            : "Finish activities with training load, or sync wellness data in intervals.icu, to see fitness and form."
                  }
                >
                  {filesOnly ? (
                    activityFilesQuery.data?.available === false ? null : (
                      <Link
                        href="/activities/files"
                        className={buttonClassName({
                          variant: "outline",
                          size: "sm",
                        })}
                      >
                        Upload activity files
                      </Link>
                    )
                  ) : intervalsConnected ? (
                    <a
                      href="https://intervals.icu"
                      target="_blank"
                      rel="noopener noreferrer"
                      className={buttonClassName({ variant: "outline", size: "sm" })}
                    >
                      Open intervals.icu
                      <ArrowUpRight aria-hidden="true" className="size-4" />
                    </a>
                  ) : wellnessOnly ? (
                    <button
                      type="button"
                      onClick={() => setTab("wellness")}
                      className={buttonClassName({ variant: "outline", size: "sm" })}
                    >
                      Open Wellness
                    </button>
                  ) : null}
                </EmptyPanel>
              </section>
              {tips.length > 0 ? (
                <AdaptiveTips
                  tips={tips}
                  experience={preferences.trainingProfile?.experience ?? null}
                />
              ) : null}
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Reveal className="min-w-0">
                  <MetricCard
                    label="Fitness"
                    value={formatOneDecimal(pmcSummary?.ctl ?? null)}
                    hint={
                      pmcSummary
                        ? `CTL · ${formatDayShort(pmcSummary.date)}`
                        : "CTL"
                    }
                    help="Fitness (CTL) is your rolling 42-day average of daily training load (TSS). More load raises it, and rest days lower it slowly."
                  />
                </Reveal>
                <Reveal className="min-w-0" delay={0.05}>
                  <MetricCard
                    label="Fatigue"
                    value={formatOneDecimal(pmcSummary?.atl ?? null)}
                    hint="ATL"
                    help="Fatigue (ATL) is your rolling 7-day average of daily training load (TSS). It moves faster than fitness and shows your recent stress."
                  />
                </Reveal>
                <Reveal className="min-w-0" delay={0.1}>
                  <MetricCard
                    label="Form"
                    value={
                      pmcSummary?.form !== null && pmcSummary?.form !== undefined
                        ? formatSigned(pmcSummary.form)
                        : "—"
                    }
                    hint="Fitness − fatigue"
                    help="Form (TSB) is fitness minus fatigue. Positive values mean fresher legs. Negative values mean you still carry fatigue."
                    status={formState?.label}
                    statusClass={
                      formState ? FORM_TONE_CLASS[formState.tone] : undefined
                    }
                  />
                </Reveal>
                <Reveal className="min-w-0" delay={0.15}>
                  <MetricCard
                    label="Ramp rate"
                    value={
                      pmcSummary?.rampRate !== null &&
                      pmcSummary?.rampRate !== undefined
                        ? formatSigned(pmcSummary.rampRate)
                        : "—"
                    }
                    hint="CTL per week"
                    help="Ramp rate is how much your fitness changes each week. A slow, steady rise is easier to hold. A fast rise raises injury risk."
                    status={rampState?.label}
                    statusClass={
                      rampState ? RAMP_TONE_CLASS[rampState.tone] : undefined
                    }
                  />
                </Reveal>
              </div>

              {tips.length > 0 ? (
                <AdaptiveTips
                  tips={tips}
                  experience={preferences.trainingProfile?.experience ?? null}
                />
              ) : null}

              <Reveal>
              <section
                aria-labelledby="pmc-heading"
                className="rounded-2xl surface-3d p-4 shadow-panel transition-[border-color] duration-200 hover:border-outline-strong sm:p-6"
              >
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2
                      id="pmc-heading"
                      className="display-title text-[1.35rem] text-on-surface"
                    >
                      Fitness and form
                    </h2>
                    <p className="mt-0.5 text-xs text-muted">
                      {usingUploadedFitness
                        ? "Training Stress Score (TSS) from your uploaded activity files drives fitness, fatigue, and form."
                        : "Training Stress Score (TSS) from each session drives fitness, fatigue, and form."}
                    </p>
                  </div>
                  <ul
                    aria-label="Chart legend"
                    className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted"
                  >
                    <li className="inline-flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className="h-0.5 w-4 rounded-full bg-[var(--chart-ctl)]"
                      />
                      Fitness
                    </li>
                    <li className="inline-flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className="h-0.5 w-4 rounded-full bg-[var(--chart-atl)]"
                      />
                      Fatigue
                    </li>
                    <li className="inline-flex items-center gap-1.5">
                      {formBars ? (
                        <span
                          aria-hidden="true"
                          className="size-2 rounded-sm bg-[var(--chart-form-positive)]"
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="h-0 w-4 border-t-2 border-dashed border-[var(--chart-tsb)]"
                        />
                      )}
                      Form
                    </li>
                    {hasProjection ? (
                      <li className="inline-flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className="h-0 w-4 border-t-2 border-dashed border-[var(--chart-axis)]"
                        />
                        Projected
                      </li>
                    ) : null}
                    {hasProjection && projectionRaceMarker ? (
                      <li className="inline-flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className="h-4 w-0 border-l-2 border-dashed border-[var(--chart-ctl)]"
                        />
                        Race day
                      </li>
                    ) : null}
                  </ul>
                </div>

                {pmcPoints.length > 0 ? (
                  <div className="mt-4">
                    <PmcChart
                      points={pmcPoints}
                      rangeStartMs={pmcRangeStartMs}
                      todayMs={todayMs}
                      projection={projection}
                      race={projectionRaceMarker}
                      rampChart
                    />
                    <p className="sr-only">
                      {summarizePmc(
                        pmcPoints,
                        pmcSummary,
                        projection,
                        projectionRaceMarker,
                      )}
                    </p>
                  </div>
                ) : (
                  <div className="mt-4">
                    <EmptyPanel
                      pose="stretch"
                      icon={TrendingUp}
                      title="No fitness data in this range"
                      body="Choose a longer range."
                    />
                  </div>
                )}
              </section>
              </Reveal>

              {intervalsConnected && !usingUploadedFitness && pmcAnchor ? (
                <Reveal>
                  <RaceProjection
                    races={projectionRaces}
                    selectedRace={selectedProjectionRace}
                    onSelectRace={setProjectionRaceId}
                    projection={projection}
                    current={pmcSummary}
                    anchor={pmcAnchor}
                    pending={eventsQuery.isPending}
                    error={eventsQuery.isError ? eventsQuery.error : null}
                    onRetry={() => void eventsQuery.refetch()}
                    isRetrying={eventsQuery.isFetching}
                    recentRecords={projectionRecentRecords}
                    allTimeRecords={projectionAllTimeRecords}
                    recordsPending={lifetimeActivitiesQuery.isPending}
                    recordsError={lifetimeActivitiesQuery.isError}
                    unitSystem={unitSystem}
                    defaultSport={projectionDefaults.sport}
                    defaultDistanceId={projectionDefaults.distanceId}
                  />
                </Reveal>
              ) : null}

              {!filesOnly ? (
              <Reveal>
              <section
                aria-labelledby="workload-heading"
                className="rounded-2xl surface-3d p-4 shadow-panel transition-[border-color] duration-200 hover:border-outline-strong sm:p-6"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h2
                      id="workload-heading"
                      className="display-title text-[1.35rem] text-on-surface"
                    >
                      Load balance
                    </h2>
                    <p className="mt-0.5 text-xs text-muted">
                      7-day training load compared with your 4-week weekly
                      average.
                    </p>
                  </div>
                  {workloadLatest &&
                  workloadLatest.ratio !== null &&
                  workloadState ? (
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 sm:block sm:text-right">
                      <AnimatedValue
                        text={`${workloadLatest.ratio.toFixed(1)}×`}
                        className="tnum display-number block text-[1.5rem] leading-none text-on-surface"
                      />
                      <p className="text-[0.68rem] font-medium text-muted sm:mt-1">
                        {formatDayShort(workloadLatest.date)} ·{" "}
                        <span className={WORKLOAD_TONE_CLASS[workloadState.tone]}>
                          {workloadState.label}
                        </span>
                      </p>
                    </div>
                  ) : null}
                </div>

                {activitiesQuery.isPending ? (
                  <div
                    aria-busy="true"
                    aria-label="Loading load balance"
                    className="mt-4"
                  >
                    <span className="sr-only">Loading load balance...</span>
                    <Skeleton
                      className="h-[260px] w-full sm:h-[280px]"
                      rounded="2xl"
                    />
                  </div>
                ) : activitiesQuery.isError ? (
                  <div className="mt-4">
                    <SectionError
                      title="Load balance could not load"
                      error={activitiesQuery.error}
                      onRetry={() => void activitiesQuery.refetch()}
                      isRetrying={activitiesQuery.isFetching}
                    />
                  </div>
                ) : workloadPoints.length === 0 ? (
                  <div className="mt-4">
                    <EmptyPanel
                      pose="run"
                      icon={Activity}
                      title="No training load in this range"
                      body="Sessions with training load will map your load balance here."
                    />
                  </div>
                ) : (
                  <div className="mt-4">
                    <ul
                      aria-label="Chart legend"
                      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted"
                    >
                      <li className="inline-flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className="h-0.5 w-4 rounded-full bg-[var(--chart-ctl)]"
                        />
                        Load ratio
                      </li>
                      <li className="inline-flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className="size-2.5 rounded-sm bg-[var(--chart-form-positive)] opacity-30"
                        />
                        Target 0.8–1.3×
                      </li>
                    </ul>
                    <div className="mt-2">
                      <WorkloadRatioChart points={workloadPoints} />
                      <p className="sr-only">
                        {summarizeWorkload(workloadPoints, workloadLatest)}
                      </p>
                    </div>
                    {monotony &&
                    monotony.monotony !== null &&
                    monotony.strain !== null ? (
                      <div className="mt-4 grid gap-3 sm:grid-cols-2">
                        <div className="rounded-xl border border-outline bg-surface-muted/40 p-3.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <p className="text-xs font-medium text-muted">
                                Monotony
                              </p>
                              <StatHelp label="Monotony">
                                Daily training load over the last 7 days, rest
                                days included as zero, divided by how much those
                                daily loads vary. A uniform week has high
                                monotony; mixing hard days with easy or rest
                                days keeps it low.
                              </StatHelp>
                            </div>
                            <span
                              className={cn(
                                "shrink-0 rounded-full px-2 py-0.5 text-[0.65rem] font-medium leading-none",
                                MONOTONY_TONE_CLASS[monotony.status],
                              )}
                            >
                              {monotonyStatusLabel(monotony.status)}
                            </span>
                          </div>
                          <p className="tnum display-number mt-2 text-[1.5rem] leading-none text-on-surface">
                            {monotony.monotony.toFixed(2)}
                          </p>
                          <p className="mt-1.5 text-xs leading-relaxed text-muted">
                            {describeMonotony(monotony)}
                          </p>
                        </div>
                        <div className="rounded-xl border border-outline bg-surface-muted/40 p-3.5">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <p className="text-xs font-medium text-muted">
                              Training strain
                            </p>
                            <StatHelp label="Training strain">
                              Weekly training load multiplied by monotony. It
                              combines how much you trained with how evenly the
                              load was spread across the week.
                            </StatHelp>
                          </div>
                          <p className="tnum display-number mt-2 text-[1.5rem] leading-none text-on-surface">
                            {Math.round(monotony.strain).toLocaleString("en-US")}
                          </p>
                          <p className="mt-1.5 text-xs leading-relaxed text-muted">
                            <span className="tnum">
                              {Math.round(monotony.weeklyLoad).toLocaleString(
                                "en-US",
                              )}
                            </span>{" "}
                            load over 7 days ×{" "}
                            <span className="tnum">
                              {monotony.monotony.toFixed(2)}
                            </span>{" "}
                            monotony across {monotony.sessions}{" "}
                            {monotony.sessions === 1 ? "session" : "sessions"}.
                          </p>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </section>
              </Reveal>
              ) : null}

              {!filesOnly && thisWeekLoad && nextWeekLoad ? (
              <Reveal>
              <section
                aria-labelledby="load-target-heading"
                className="rounded-2xl surface-3d p-4 shadow-panel transition-[border-color] duration-200 hover:border-outline-strong sm:p-6"
              >
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2
                      id="load-target-heading"
                      className="display-title flex items-center gap-2 text-[1.35rem] text-on-surface"
                    >
                      <Target aria-hidden="true" className="size-5 shrink-0 text-muted" />
                      Weekly load target
                    </h2>
                    <p className="mt-0.5 text-xs text-muted">
                      Planned load comes from the load targets on calendar
                      events.
                    </p>
                  </div>
                  <Link
                    href="/calendar"
                    className={buttonClassName({ variant: "outline", size: "sm" })}
                  >
                    Open calendar
                  </Link>
                </div>

                {intervalsConnected && eventsQuery.isPending ? (
                  <div
                    aria-busy="true"
                    aria-label="Loading weekly load target"
                    className="mt-4 grid gap-3 sm:grid-cols-2"
                  >
                    <Skeleton className="h-32 w-full" rounded="2xl" />
                    <Skeleton className="h-32 w-full" rounded="2xl" />
                  </div>
                ) : (
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <div className="min-w-0 rounded-2xl bg-surface-container/55 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-medium text-muted">
                          This week ·{" "}
                          {formatDateRange(
                            thisWeekLoad.weekStart,
                            thisWeekLoad.weekEnd,
                          )}
                        </p>
                        <span
                          className={cn(
                            "rounded-md px-1.5 py-1 text-[0.65rem] font-medium leading-none",
                            LOAD_TARGET_TONE_CLASS[thisWeekLoad.tone],
                          )}
                        >
                          {LOAD_TARGET_LABEL[thisWeekLoad.tone]}
                        </span>
                      </div>
                      {thisWeekLoad.plannedLoad !== null ? (
                        <>
                          <p className="mt-2 flex flex-wrap items-baseline gap-x-1.5">
                            <span className="display-number text-[1.6rem] leading-none text-on-surface">
                              {formatVolumeValue(
                                "load",
                                thisWeekLoad.actualLoad,
                                unitSystem,
                              )}
                            </span>
                            <span className="tnum text-sm text-muted">
                              of{" "}
                              {formatVolumeValue(
                                "load",
                                thisWeekLoad.plannedLoad,
                                unitSystem,
                              )}{" "}
                              planned
                            </span>
                          </p>
                          <div
                            role="progressbar"
                            aria-label="Load done this week"
                            aria-valuemin={0}
                            aria-valuemax={Math.round(thisWeekLoad.plannedLoad)}
                            aria-valuenow={Math.round(thisWeekLoad.actualLoad)}
                            className="mt-3 h-2 w-full overflow-hidden rounded-full bg-surface-container"
                          >
                            <div
                              className="h-full rounded-full transition-[width] duration-300"
                              style={{
                                width: `${Math.min(
                                  100,
                                  Math.max(0, thisWeekLoad.percent ?? 0),
                                )}%`,
                                backgroundColor:
                                  LOAD_TARGET_BAR_COLOR[thisWeekLoad.tone],
                              }}
                            />
                          </div>
                          <p className="tnum mt-2 text-xs text-muted">
                            {thisWeekLoad.percent ?? 0}% of target ·{" "}
                            {thisWeekLoad.plannedCount} planned{" "}
                            {thisWeekLoad.plannedCount === 1
                              ? "event"
                              : "events"}
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="display-number mt-2 text-[1.6rem] leading-none text-on-surface">
                            {formatVolumeValue(
                              "load",
                              thisWeekLoad.actualLoad,
                              unitSystem,
                            )}
                          </p>
                          <p className="mt-2 text-xs leading-relaxed text-muted">
                            No load planned for this week. Add a load target to
                            an event in the calendar to set the weekly goal.
                          </p>
                        </>
                      )}
                    </div>
                    <div className="min-w-0 rounded-2xl bg-surface-container/55 p-4">
                      <p className="text-xs font-medium text-muted">
                        Next week ·{" "}
                        {formatDateRange(
                          nextWeekLoad.weekStart,
                          nextWeekLoad.weekEnd,
                        )}
                      </p>
                      {nextWeekLoad.plannedLoad !== null ? (
                        <>
                          <p className="mt-2 flex flex-wrap items-baseline gap-x-1.5">
                            <span className="display-number text-[1.6rem] leading-none text-on-surface">
                              {formatVolumeValue(
                                "load",
                                nextWeekLoad.plannedLoad,
                                unitSystem,
                              )}
                            </span>
                            <span className="text-sm text-muted">
                              planned load
                            </span>
                          </p>
                          <p className="tnum mt-2 text-xs text-muted">
                            {nextWeekLoad.plannedCount} planned{" "}
                            {nextWeekLoad.plannedCount === 1
                              ? "event"
                              : "events"}
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="display-number mt-2 text-[1.6rem] leading-none text-muted">
                            —
                          </p>
                          <p className="mt-2 text-xs leading-relaxed text-muted">
                            Nothing planned for next week yet.
                          </p>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </section>
              </Reveal>
              ) : null}
            </>
          )}

          {insights.length > 0 ? (
            <FitnessInsights insights={insights} />
          ) : null}

          {!activitiesQuery.isPending ? (
            <FeelRecoveryInsights
              activities={activitiesQuery.data ?? []}
              wellness={wellnessQuery.data ?? []}
              range={range}
            />
          ) : null}
            </>
          ) : null}

          {tab === "volume" ? (
            <>
              <LifetimeTotals
        totals={lifetime}
        pending={lifetimePending}
        error={lifetimeError}
        onRetry={retryLifetime}
        isRetrying={lifetimeRetrying}
        unitSystem={unitSystem}
      />

              <ProgressionSection
        wellness={wellnessQuery.data ?? []}
        activities={activitiesQuery.data ?? []}
        activitiesPending={activitiesQuery.isPending}
        activitiesError={activitiesQuery.isError ? activitiesQuery.error : null}
        onRetryActivities={() => void activitiesQuery.refetch()}
        isRetryingActivities={activitiesQuery.isFetching}
        range={range}
        weekStartsOn={preferences.firstDayOfWeek}
        unitSystem={unitSystem}
        defaultSport={mainSportGroup(
          preferences.trainingProfile?.mainSport ?? null,
        )}
      />

      <Reveal>
      <section
        aria-labelledby="volume-heading"
        className="rounded-2xl surface-3d p-4 shadow-panel transition-[border-color] duration-200 hover:border-outline-strong sm:p-6"
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2
              id="volume-heading"
              className="display-title text-[1.35rem] text-on-surface"
            >
              Training volume
            </h2>
          </div>
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
            <div className="min-w-0 max-w-full">
              <span id="volume-metric-label" className="sr-only">
                Volume metric
              </span>
              <SegmentedControl
                name="volume-metric"
                value={volumeMetric}
                options={VOLUME_METRIC_OPTIONS}
                onChange={setVolumeMetric}
                labelledBy="volume-metric-label"
              />
            </div>
            <div className="min-w-0 max-w-full">
              <span id="volume-granularity-label" className="sr-only">
                Volume grouping
              </span>
              <SegmentedControl
                name="volume-granularity"
                value={volumeGranularity}
                options={VOLUME_GRANULARITY_OPTIONS}
                onChange={setVolumeGranularity}
                labelledBy="volume-granularity-label"
              />
            </div>
          </div>
        </div>

        {activitiesQuery.isPending ? (
          <div
            aria-busy="true"
            aria-label="Loading training volume"
            className="mt-4"
          >
            <span className="sr-only">Loading training volume...</span>
            <Skeleton className="h-[280px] w-full" rounded="2xl" />
          </div>
        ) : activitiesQuery.isError ? (
          <div className="mt-4">
            <SectionError
              title="Training volume could not load"
              error={activitiesQuery.error}
              onRetry={() => void activitiesQuery.refetch()}
              isRetrying={activitiesQuery.isFetching}
            />
          </div>
        ) : !hasVolume || !volumeSeries ? (
          <div className="mt-4">
            <EmptyPanel
              pose="run"
              icon={Activity}
              title="No completed activities in this range"
              body="Completed sessions will appear here."
            >
              <Link
                href="/activities"
                className={buttonClassName({ variant: "outline", size: "sm" })}
              >
                Open activities
              </Link>
            </EmptyPanel>
          </div>
        ) : (
          <div className="mt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="tnum text-xs text-muted">
                Total{" "}
                <span className="font-semibold text-on-surface">
                  <AnimatedValue
                    text={formatVolumeValue(
                      volumeMetric,
                      volumeSeries.total,
                      unitSystem,
                    )}
                  />
                </span>
              </p>
            </div>
            <VolumeChart
              series={volumeSeries}
              metric={volumeMetric}
              unitSystem={unitSystem}
              loadTargets={showLoadTargetLine ? weeklyLoadTargets : null}
            />
            <ul
              aria-label="Sport legend"
              className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted"
            >
              {volumeSeries.groups.map((group) => (
                <li key={group} className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full"
                    style={{ backgroundColor: SPORT_COLOR_VAR[group] }}
                  />
                  <span className="font-medium text-on-surface">
                    {SPORT_GROUPS[group].label}
                  </span>
                </li>
              ))}
              {volumeTrend &&
              volumeSeries.buckets.length >= volumeTrend.rollingWindow ? (
                <li className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="h-0.5 w-4 rounded-full bg-[var(--chart-tsb)]"
                  />
                  <span className="font-medium text-on-surface">
                    {volumeTrend.rollingWindow}-
                    {volumeSeries.granularity === "week" ? "week" : "month"}{" "}
                    average
                  </span>
                </li>
              ) : null}
              {showLoadTargetLine ? (
                <li className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="h-0 w-4 border-t-2 border-dashed border-[var(--chart-ctl)]"
                  />
                  <span className="font-medium text-on-surface">
                    Planned load
                  </span>
                </li>
              ) : null}
            </ul>
            {showLoadTargetLine ? (
              <p className="mt-2 text-xs leading-relaxed text-muted">
                Dashed line: load planned on calendar events.
              </p>
            ) : null}
            {volumeSeries.autoMonthly ? (
              <p className="mt-2 text-xs leading-relaxed text-muted">
                Monthly totals are used for ranges over three years.
              </p>
            ) : null}
            {volumeTrend && volumeTrend.best ? (
              <p className="mt-2 text-xs leading-relaxed text-muted">
                Average{" "}
                <span className="tnum font-medium text-on-surface">
                  {formatVolumeValue(
                    volumeMetric,
                    volumeTrend.average,
                    unitSystem,
                  )}
                </span>{" "}
                per{" "}
                {volumeSeries.granularity === "week" ? "week" : "month"} ·{" "}
                Peak{" "}
                <span className="tnum font-medium text-on-surface">
                  {formatVolumeValue(
                    volumeMetric,
                    volumeTrend.best.total,
                    unitSystem,
                  )}
                </span>{" "}
                ({volumeTrend.best.label})
                {volumeTrend.recentAverage !== null &&
                volumeTrend.changePct !== null ? (
                  <>
                    {" "}
                    · Last {volumeTrend.rollingWindow}{" "}
                    {volumeSeries.granularity === "week"
                      ? "weeks"
                      : "months"}{" "}
                    {formatVolumeValue(
                      volumeMetric,
                      volumeTrend.recentAverage,
                      unitSystem,
                    )}{" "}
                    ({formatSigned(volumeTrend.changePct, 0)}% vs the previous{" "}
                    {volumeTrend.rollingWindow})
                  </>
                ) : null}
              </p>
            ) : null}
            <p className="sr-only">
              {summarizeVolume(
                volumeSeries.buckets,
                volumeSeries.granularity,
                volumeMetric,
                volumeSeries.total,
                unitSystem,
              )}
            </p>
          </div>
        )}
      </section>
      </Reveal>

      <Reveal>
      <section
        aria-labelledby="zones-heading"
        className="rounded-2xl surface-3d p-4 shadow-panel transition-[border-color] duration-200 hover:border-outline-strong sm:p-6"
      >
        <div className="mb-4">
          <h2
            id="zones-heading"
            className="display-title text-[1.35rem] text-on-surface"
          >
            Time in zones
          </h2>
        </div>

        {zonesQuery.isPending ? (
          <div
            aria-busy="true"
            aria-label="Loading zone distribution"
            className="grid gap-4 md:grid-cols-2"
          >
            <span className="sr-only">Loading zone distribution...</span>
            <Skeleton className="h-56 w-full" rounded="2xl" />
            <Skeleton className="h-56 w-full" rounded="2xl" />
          </div>
        ) : zonesQuery.isError ? (
          <SectionError
            title="Zone distribution could not load"
            error={zonesQuery.error}
            onRetry={() => void zonesQuery.refetch()}
            isRetrying={zonesQuery.isFetching}
          />
        ) : !hasZones ? (
          <EmptyPanel
            pose="search"
            icon={HeartPulse}
            title="No zone data in this range"
            body="Activities with zone times will add up here."
          />
        ) : (
          <ActivityZones
            zoneSets={zoneSets}
            unitSystem={unitSystem}
            group="other"
          />
        )}
      </section>
      </Reveal>

              {hasZones ? <IntensityMixCard zoneSets={zoneSets} /> : null}

              <PersonalRecordsSection
                sports={personalRecords}
                unitSystem={unitSystem}
                season={prSeason}
                onSeasonChange={setPrSeason}
              />

              <PeerComparisonSection
                demo={demo}
                sports={personalRecords}
                season={prSeason}
                onSeasonChange={setPrSeason}
              />
            </>
          ) : null}

          {tab === "wellness" ? (
            <>
              {hasWellnessSeries ? (
                <WellnessSection
                  series={wellnessSeries}
                  wellness={wellnessQuery.data ?? []}
                  range={range}
                  unitSystem={unitSystem}
                />
              ) : !garminConnected ? (
                <section
                  aria-label="No wellness data"
                  className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
                >
                  <EmptyPanel
                    pose="sleep"
                    icon={HeartPulse}
                    title="No wellness data yet"
                    body={
                      fitbitConnected && !intervalsConnected
                        ? "Sync your Fitbit with the Google Health app to see sleep, HRV, resting heart rate, and steps here."
                        : corosConnected && !intervalsConnected
                          ? "Sync your COROS watch with the COROS app to see sleep, HRV, resting heart rate, and steps here."
                        : wearableConnected && !intervalsConnected
                          ? "Tap Sync on your wearable connection in Settings after you add data to see sleep, HRV, resting heart rate, and steps here."
                        : intervalsConnected
                          ? "Sync sleep, HRV, resting heart rate, or steps from intervals.icu to see wellness trends."
                          : "Connect a wearable that syncs sleep, HRV, resting heart rate, or steps to see wellness trends."
                    }
                  >
                    {intervalsConnected ? (
                      <a
                        href="https://intervals.icu"
                        target="_blank"
                        rel="noopener noreferrer"
                        className={buttonClassName({
                          variant: "outline",
                          size: "sm",
                        })}
                      >
                        Open intervals.icu
                        <ArrowUpRight aria-hidden="true" className="size-4" />
                      </a>
                    ) : null}
                  </EmptyPanel>
                </section>
              ) : null}

              {garminConnected ? (
                <GarminRecoverySection
                  intervalsConnected={intervalsConnected}
                  rangeId={garminRangeId}
                  onRangeChange={setGarminRangeId}
                />
              ) : null}

              {garminConnected ? (
                <GarminRecentActivities rangeId={garminRangeId} />
              ) : null}
            </>
          ) : null}

          {tab === "health" ? (
            <HealthSection
              wellness={wellnessQuery.data ?? []}
              today={today}
              range={range}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}
