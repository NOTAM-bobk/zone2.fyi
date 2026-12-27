"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Flame,
  Link2,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  StickyNote,
  Target,
  Unlink,
  Watch,
} from "lucide-react";
import { ActivityAllFields } from "@/components/activities/activity-all-fields";
import { ActivityStatGraphDialog } from "@/components/activities/activity-stat-graph-dialog";
import type { ActivityChartFocusRequest } from "@/components/activities/activity-chart";
import { ActivityIntervalStrip } from "@/components/activities/activity-interval-strip";
import { ActivityCustomMetricsPanel } from "@/components/activities/activity-custom-metrics-panel";
import { ActivityNotesPanel } from "@/components/activities/activity-notes-panel";
import { ActivityVisibilityMenu } from "@/components/activities/activity-visibility-menu";
import { ActivityIntervals } from "@/components/activities/activity-intervals";
import { ActivityOverlayPanel } from "@/components/activities/activity-overlay-panel";
import { ActivityGearCard } from "@/components/activities/activity-gear-card";
import { ActivitySplits } from "@/components/activities/activity-splits";
import { ActivityWeatherCard } from "@/components/activities/activity-weather-card";
import { ActivityZonesPace } from "@/components/activities/activity-zones";
import { DataError } from "@/components/app/data-error";
import { Button, buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LimitedBadge } from "@/components/ui/limited-badge";
import { inputClassName } from "@/components/ui/secret-input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { SportTile } from "@/components/ui/sport-mark";
import {
  useActivitiesAround,
  useActivityDetail,
  useActivityIntervals,
  useActivityStreams,
} from "@/hooks/use-activity-detail";
import { useUpdateActivity } from "@/hooks/use-activity-notes";
import { useActivityVisibility } from "@/hooks/use-activity-visibility";
import { useEventActivityLinks } from "@/hooks/use-event-links";
import { useSavedActivities } from "@/hooks/use-saved-activities";
import { useActivitiesRange } from "@/hooks/use-activities";
import { useEventsRange } from "@/hooks/use-calendar-data";
import { useWellnessDay, useWellnessRange } from "@/hooks/use-fitness-data";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { ApiClientError } from "@/lib/api-client";
import { computeAerobicDecoupling } from "@/lib/activity-analytics";
import { firstRoutePoint } from "@/lib/activity-route";
import {
  buildDistanceAxis,
  buildSplits,
  getRoutePoints,
  getStreamMaximums,
  hasStreamData,
  resolveIntervalRange,
  seriesHasValues,
} from "@/lib/activity-analysis";
import {
  buildEffortStats,
  buildHeaderStats,
  buildStatGroups,
  formatIntervalType,
  getIntervalName,
  resolveAdjacentActivities,
  type ActivityStreamPanel,
  type DetailStat,
} from "@/lib/activity-detail";
import {
  DEFAULT_TREND_WINDOW_DAYS,
  FEEL_OPTIONS,
  RPE_OPTIONS,
  activityTrendRange,
  type ActivityTrendMetric,
  type TrendWindowDays,
} from "@/lib/activity-trends";
import { detectAutoIntervals } from "@/lib/auto-intervals";
import { getActivityDateKey } from "@/lib/calendar";
import {
  MAX_EVENT_LINK_DAY_GAP,
  activitySummaryFromDetail,
  applyEventActivityLinks,
  buildPlannedVsActual,
  findLinkedEventForActivity,
} from "@/lib/event-links";
import { addDays } from "@/lib/date-keys";
import {
  formatActivityDate,
  formatDayLong,
  getLocalTimeLabel,
} from "@/lib/calendar-format";
import {
  ACTIVITY_DESCRIPTION_MAX_LENGTH,
  ACTIVITY_EFFORT_MAX_GRAMS,
  ACTIVITY_NAME_MAX_LENGTH,
} from "@/lib/activity-notes";
import { toSavedActivityDraftFromDetail } from "@/lib/saved-activities";
import { getSportGroup, getSportLabel } from "@/lib/sports";
import { cn } from "@/lib/utils";

// Analytics, stream charts, and the Leaflet route map are heavy chunks. Load
// each one on demand so the activity header and stats show right away.
function AnalyticsLoading() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading activity analytics"
      className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
    >
      <span className="sr-only">Loading activity analytics...</span>
      <Skeleton className="h-5 w-36" rounded="md" />
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <Skeleton className="h-20 w-full" rounded="xl" />
        <Skeleton className="h-20 w-full" rounded="xl" />
        <Skeleton className="h-20 w-full" rounded="xl" />
      </div>
    </div>
  );
}

function ChartLoading() {
  return (
    <div aria-busy="true" aria-label="Loading stream charts" className="space-y-4">
      <span className="sr-only">Loading stream charts...</span>
      <Skeleton className="h-12 w-full" rounded="2xl" />
      <Skeleton className="h-28 w-full" rounded="2xl" />
      <Skeleton className="h-28 w-full" rounded="2xl" />
    </div>
  );
}

function MapLoading() {
  return (
    <div aria-busy="true" aria-label="Loading route map">
      <span className="sr-only">Loading route map...</span>
      <Skeleton className="h-72 w-full" rounded="2xl" />
    </div>
  );
}

const ActivityAnalytics = dynamic(
  () =>
    import("@/components/activities/activity-analytics").then(
      (mod) => mod.ActivityAnalytics,
    ),
  { loading: () => <AnalyticsLoading /> },
);

const ActivityChart = dynamic(
  () =>
    import("@/components/activities/activity-chart").then(
      (mod) => mod.ActivityChart,
    ),
  { loading: () => <ChartLoading /> },
);

const ActivityMap = dynamic(
  () =>
    import("@/components/activities/activity-map").then(
      (mod) => mod.ActivityMap,
    ),
  { loading: () => <MapLoading /> },
);

type CopyState = "idle" | "copied" | "error";

type IntervalSource = "watch" | "auto";

type ActivityTab = "timeline" | "analysis" | "splits" | "route" | "data";

type TrendTarget = {
  statLabel: string;
  metric: ActivityTrendMetric;
  secondaryMetric?: ActivityTrendMetric;
  secondaryLabel?: string;
};

type ResolvedGraph =
  | {
      kind: "focus";
      panel?: ActivityStreamPanel;
      axis?: "time" | "distance";
    }
  | { kind: "trend"; metric: ActivityTrendMetric };

function parseEffortInteger(
  value: string,
  label: string,
  min: number,
  max: number,
): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: `${label} must be a whole number.` };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return {
      ok: false,
      error: `${label} must be between ${min.toLocaleString("en-US")} and ${max.toLocaleString("en-US")}.`,
    };
  }
  return { ok: true, value: parsed };
}

const INTERVAL_SOURCE_OPTIONS: readonly {
  value: IntervalSource;
  label: string;
}[] = [
  { value: "watch", label: "Watch intervals" },
  { value: "auto", label: "Auto intervals" },
];

function ActivityDetailSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading activity"
      className="space-y-6 sm:space-y-8"
    >
      <span className="sr-only">Loading activity...</span>
      <div aria-hidden="true" className="space-y-6">
        <div className="rounded-2xl surface-3d p-5 shadow-panel sm:p-7">
          <div className="flex items-center justify-between gap-3">
            <Skeleton className="h-4 w-24" rounded="md" />
            <div className="flex gap-2">
              <Skeleton className="h-9 w-20" rounded="full" />
              <Skeleton className="h-9 w-28" rounded="full" />
            </div>
          </div>
          <div className="mt-5 flex items-start gap-4 sm:gap-5">
            <Skeleton className="size-12 shrink-0" rounded="2xl" />
            <div className="min-w-0 flex-1">
              <Skeleton className="h-7 w-64 max-w-full" rounded="md" />
              <Skeleton className="mt-3 h-4 w-48 max-w-full" rounded="md" />
            </div>
          </div>
          <div className="mt-6 flex flex-wrap gap-x-10 gap-y-4">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index}>
                <Skeleton className="h-3 w-14" rounded="md" />
                <Skeleton className="mt-2 h-6 w-20" rounded="md" />
              </div>
            ))}
          </div>
          <div className="mt-6 border-b border-outline pb-3">
            <Skeleton className="h-4 w-20" rounded="md" />
          </div>
        </div>
        <div className="flex gap-4 border-b border-outline pb-3">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-4 w-16" rounded="md" />
          ))}
        </div>
        <div className="rounded-2xl surface-3d p-5 shadow-panel sm:p-6">
          <div className="space-y-4">
            {Array.from({ length: 3 }, (_, index) => (
              <Skeleton key={index} className="h-28 w-full" rounded="2xl" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function SectionError({
  title,
  error,
  onRetry,
  isRetrying,
}: {
  title: string;
  error: Error;
  onRetry: () => void;
  isRetrying: boolean;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[color-mix(in_oklab,var(--error)_35%,transparent)] bg-error-container/60 px-4 py-3 text-sm text-on-error-container"
    >
      <span>
        <span className="font-semibold">{title}.</span> {error.message}
      </span>
      <button
        type="button"
        onClick={onRetry}
        disabled={isRetrying}
        className="inline-flex items-center gap-1.5 rounded-lg border border-current/30 px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-error-container/50 disabled:opacity-60"
      >
        {isRetrying ? (
          <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />
        ) : (
          <RefreshCw aria-hidden="true" className="size-3.5" />
        )}
        Try again
      </button>
    </div>
  );
}

function IntervalsSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading intervals"
      className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
    >
      <span className="sr-only">Loading intervals...</span>
      <div aria-hidden="true">
        <Skeleton className="h-5 w-28" rounded="md" />
        <Skeleton className="mt-2 h-3 w-64 max-w-full" rounded="md" />
        <div className="mt-4 space-y-2">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-12 w-full" rounded="xl" />
          ))}
        </div>
      </div>
    </div>
  );
}

function NotFoundPanel() {
  return (
    <section
      aria-labelledby="activity-not-found"
      className="rounded-2xl surface-3d p-6 shadow-panel sm:p-8"
    >
      <h1
        id="activity-not-found"
        className="display-title text-[1.7rem] text-on-surface"
      >
        Activity not found
      </h1>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
        This activity does not exist or is not visible to the connected
        intervals.icu account.
      </p>
      <div className="mt-5 flex flex-wrap gap-3">
        <Link href="/activities" className={buttonClassName()}>
          Back to activities
        </Link>
        <Link
          href="/calendar"
          className={buttonClassName({ variant: "outline" })}
        >
          Open calendar
        </Link>
      </div>
    </section>
  );
}

export function ActivityDetailView({
  activityId,
  readOnly = false,
}: {
  activityId: string;
  /** Demo sessions are read-only. */
  readOnly?: boolean;
}) {
  const unitSystem = useUnitSystem();
  const todayKey = useTodayKey();
  const detailQuery = useActivityDetail(activityId);
  const updateActivity = useUpdateActivity(activityId);
  const aroundQuery = useActivitiesAround(activityId);
  const savedActivities = useSavedActivities();
  const detail = detailQuery.data;
  const enabled = Boolean(detail && !detail.limited);
  const visibilityQuery = useActivityVisibility(
    activityId,
    enabled && !readOnly,
  );
  const intervalsQuery = useActivityIntervals(activityId, enabled);
  const streamsQuery = useActivityStreams(activityId, enabled);

  const [intervalSource, setIntervalSource] = useState<IntervalSource>("watch");
  const [selectedIntervalIndex, setSelectedIntervalIndex] = useState<
    number | null
  >(null);
  const [cursorIndex, setCursorIndex] = useState<number | null>(null);
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const copyTimerRef = useRef<number | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ActivityTab>("timeline");
  // null = not toggled yet: All fields start open from the md breakpoint
  // (CSS decides, so server and client render the same markup).
  const [fieldsOpen, setFieldsOpen] = useState<boolean | null>(null);
  const [editing, setEditing] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [descriptionDraft, setDescriptionDraft] = useState("");
  const [rpeDraft, setRpeDraft] = useState("");
  const [feelDraft, setFeelDraft] = useState("");
  const [carbsUsedDraft, setCarbsUsedDraft] = useState("");
  const [carbsIngestedDraft, setCarbsIngestedDraft] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [chartFocus, setChartFocus] =
    useState<ActivityChartFocusRequest | null>(null);
  const focusIdRef = useRef(0);
  const [trendTarget, setTrendTarget] = useState<TrendTarget | null>(null);
  const [trendDays, setTrendDays] = useState<TrendWindowDays>(
    DEFAULT_TREND_WINDOW_DAYS,
  );
  // The stat button that opened the trend dialog gets focus back on close.
  const trendTriggerRef = useRef<HTMLElement | null>(null);
  const {
    links: eventActivityLinks,
    clearLink: clearEventActivityLink,
  } = useEventActivityLinks();

  // Fitness and fatigue can come from the wellness day when the activity
  // payload does not carry them. The effort stats stay hidden if neither has
  // a value.
  const activityDay = detail ? getActivityDateKey(detail) : null;
  const needsLoadFallback = Boolean(
    detail &&
      !detail.limited &&
      activityDay &&
      (detail.fitness === null || detail.fatigue === null),
  );
  const wellnessDayQuery = useWellnessDay(
    needsLoadFallback ? activityDay : null,
    needsLoadFallback,
  );
  const trendRange = useMemo(
    () =>
      trendTarget && activityDay
        ? activityTrendRange(activityDay, trendDays)
        : null,
    [activityDay, trendDays, trendTarget],
  );
  const trendHistoryQuery = useActivitiesRange(trendRange);
  const trendUsesWellness = Boolean(
    trendTarget &&
      (trendTarget.metric === "fitness" ||
        trendTarget.metric === "fatigue" ||
        trendTarget.metric === "form"),
  );
  const trendWellnessQuery = useWellnessRange(
    trendUsesWellness ? trendRange : null,
  );
  // Manual links can point to an event up to 7 days away, so load that whole
  // window to find the planned event for this activity.
  const planRange = useMemo(
    () =>
      activityDay
        ? {
            from: addDays(activityDay, -MAX_EVENT_LINK_DAY_GAP),
            to: addDays(activityDay, MAX_EVENT_LINK_DAY_GAP),
          }
        : null,
    [activityDay],
  );
  const planEventsQuery = useEventsRange(
    planRange,
    Boolean(detail && !detail.limited),
  );

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const streams = streamsQuery.data ?? null;
  const weatherPoint = firstRoutePoint(streams);
  const watchIntervals = intervalsQuery.data ?? [];
  const autoIntervals = useMemo(
    () =>
      streams && detail
        ? detectAutoIntervals({
            streams,
            sportGroup: getSportGroup(detail.type),
            ftpWatts: detail.ftpWatts,
            weightedAverageWatts: detail.weightedAverageWatts,
            maxHeartRate: detail.maxHeartRate,
          })
        : [],
    [detail, streams],
  );
  // Use auto intervals by default when the watch recorded none.
  const effectiveIntervalSource: IntervalSource =
    intervalSource === "watch" &&
    watchIntervals.length === 0 &&
    autoIntervals.length > 0
      ? "auto"
      : intervalSource;
  const intervals =
    effectiveIntervalSource === "auto" ? autoIntervals : watchIntervals;
  const safeSelectedIndex =
    selectedIntervalIndex !== null &&
    selectedIntervalIndex >= 0 &&
    selectedIntervalIndex < intervals.length
      ? selectedIntervalIndex
      : null;
  const selectedInterval =
    safeSelectedIndex !== null ? intervals[safeSelectedIndex] ?? null : null;

  const streamMaximums = useMemo(() => getStreamMaximums(streams), [streams]);
  const streamDecoupling = useMemo(
    () =>
      detail && detail.decouplingPercent === null
        ? computeAerobicDecoupling(streams)
        : null,
    [detail, streams],
  );
  const wellnessDay = needsLoadFallback ? (wellnessDayQuery.data ?? null) : null;
  const statsDetail = useMemo(() => {
    if (!detail) return null;
    let next = detail;
    if (streamDecoupling !== null) {
      next = { ...next, decouplingPercent: streamDecoupling };
    }
    if (needsLoadFallback && wellnessDay) {
      const fitness =
        detail.fitness ??
        (wellnessDay.ctl !== null && wellnessDay.ctl > 0
          ? wellnessDay.ctl
          : null);
      const fatigue =
        detail.fatigue ??
        (wellnessDay.atl !== null && wellnessDay.atl > 0
          ? wellnessDay.atl
          : null);
      if (fitness !== detail.fitness || fatigue !== detail.fatigue) {
        next = { ...next, fitness, fatigue };
      }
    }
    return next;
  }, [detail, needsLoadFallback, streamDecoupling, wellnessDay]);
  const headerStats = useMemo(
    () => (detail ? buildHeaderStats(detail, unitSystem) : []),
    [detail, unitSystem],
  );
  const effortStats = useMemo(
    () => (statsDetail ? buildEffortStats(statsDetail) : []),
    [statsDetail],
  );
  const statGroups = useMemo(
    () =>
      statsDetail
        ? buildStatGroups(statsDetail, unitSystem, streamMaximums)
        : [],
    [statsDetail, streamMaximums, unitSystem],
  );
  const trendHistory = useMemo(() => {
    const base = trendHistoryQuery.data ?? [];
    if (!trendUsesWellness || !trendWellnessQuery.data) return base;
    const byDate = new Map(
      trendWellnessQuery.data.map((day) => [day.date, day]),
    );
    return base.map((activity) => {
      const date = getActivityDateKey(activity);
      const day = date ? byDate.get(date) : undefined;
      if (!day) return activity;
      return {
        ...activity,
        fitness:
          activity.fitness ??
          (day.ctl !== null && day.ctl > 0 ? day.ctl : null),
        fatigue:
          activity.fatigue ??
          (day.atl !== null && day.atl > 0 ? day.atl : null),
      };
    });
  }, [trendHistoryQuery.data, trendUsesWellness, trendWellnessQuery.data]);
  const trendLoading = trendTarget
    ? trendHistoryQuery.isPending ||
      trendHistoryQuery.isPlaceholderData ||
      (trendUsesWellness && trendWellnessQuery.isPending)
    : false;
  const trendError =
    trendHistoryQuery.error ??
    (trendUsesWellness ? trendWellnessQuery.error : null) ??
    null;
  // Planned event for this activity: manual link, intervals.icu pairing, or
  // the same-day match used by the calendar.
  const plannedEvent = useMemo(() => {
    if (!detail || detail.limited || !activityDay) return null;
    const events = planEventsQuery.data ?? [];
    if (events.length === 0) return null;
    const current = activitySummaryFromDetail(detail);
    const summaries = applyEventActivityLinks(
      [current, ...(aroundQuery.data ?? [])],
      events,
      eventActivityLinks,
    );
    return findLinkedEventForActivity({
      events,
      activities: summaries,
      activityId: detail.id,
      pairedEventId: detail.pairedEventId ?? null,
      todayKey: todayKey ?? activityDay,
      links: eventActivityLinks,
    });
  }, [
    activityDay,
    aroundQuery.data,
    detail,
    eventActivityLinks,
    planEventsQuery.data,
    todayKey,
  ]);
  const plannedComparison = useMemo(
    () =>
      detail && plannedEvent
        ? {
            ...buildPlannedVsActual(detail, plannedEvent.event, unitSystem),
            source: plannedEvent.source,
          }
        : null,
    [detail, plannedEvent, unitSystem],
  );
  const splits = useMemo(
    () => buildSplits(streams, unitSystem),
    [streams, unitSystem],
  );
  const routePoints = useMemo(() => getRoutePoints(streams), [streams]);
  const hasRoute = routePoints.length >= 2;
  const hasStreams = hasStreamData(streams);
  const highlightRange = useMemo(
    () =>
      selectedInterval && streams
        ? resolveIntervalRange(selectedInterval, streams)
        : null,
    [selectedInterval, streams],
  );
  const highlightLabel =
    selectedInterval && safeSelectedIndex !== null
      ? `interval ${safeSelectedIndex + 1}${
          getIntervalName(selectedInterval, safeSelectedIndex) ===
          `Interval ${safeSelectedIndex + 1}`
            ? ""
            : ` · ${getIntervalName(selectedInterval, safeSelectedIndex)}`
        }`
      : null;

  const adjacent = useMemo(
    () =>
      resolveAdjacentActivities(
        aroundQuery.data ?? [],
        activityId,
        detail?.startDateLocal ?? null,
        detail?.startDate ?? null,
      ),
    [
      activityId,
      aroundQuery.data,
      detail?.startDate,
      detail?.startDateLocal,
    ],
  );

  async function handleCopyLink() {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard is not available.");
      }
      // When the activity is shared with "Anyone with link", Copy link copies
      // the public share link. Otherwise it copies this page.
      const sharePath =
        visibilityQuery.data?.visibility === "link"
          ? visibilityQuery.data.sharePath
          : null;
      await navigator.clipboard.writeText(
        sharePath ? `${window.location.origin}${sharePath}` : window.location.href,
      );
      setCopyState("copied");
    } catch {
      setCopyState("error");
    }
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopyState("idle");
      copyTimerRef.current = null;
    }, 2_200);
  }

  function handleSelectInterval(index: number) {
    setSelectedIntervalIndex((previous) =>
      previous === index ? null : index,
    );
  }

  function handleIntervalSourceChange(next: IntervalSource) {
    setIntervalSource(next);
    setSelectedIntervalIndex(null);
  }

  function handleClearHighlight() {
    setSelectedIntervalIndex(null);
  }

  function openEdit() {
    if (!detail) return;
    setNameDraft(detail.name);
    setDescriptionDraft(detail.description ?? "");
    setRpeDraft(detail.rpe !== null ? String(detail.rpe) : "");
    setFeelDraft(detail.feel !== null ? String(detail.feel) : "");
    setCarbsUsedDraft(
      detail.carbsUsedGrams !== null
        ? String(Math.round(detail.carbsUsedGrams))
        : "",
    );
    setCarbsIngestedDraft(
      detail.carbsIngestedGrams !== null
        ? String(Math.round(detail.carbsIngestedGrams))
        : "",
    );
    setEditError(null);
    setEditing(true);
  }

  function cancelEdit() {
    setEditing(false);
    setEditError(null);
  }

  async function handleSaveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (updateActivity.isPending) return;
    setEditError(null);
    const rpe = parseEffortInteger(rpeDraft, "RPE", 1, 10);
    if (!rpe.ok) {
      setEditError(rpe.error);
      return;
    }
    const feel = parseEffortInteger(feelDraft, "Feel", 1, 5);
    if (!feel.ok) {
      setEditError(feel.error);
      return;
    }
    const carbsUsed = parseEffortInteger(
      carbsUsedDraft,
      "CHO used",
      0,
      ACTIVITY_EFFORT_MAX_GRAMS,
    );
    if (!carbsUsed.ok) {
      setEditError(carbsUsed.error);
      return;
    }
    const carbsIngested = parseEffortInteger(
      carbsIngestedDraft,
      "CHO in",
      0,
      ACTIVITY_EFFORT_MAX_GRAMS,
    );
    if (!carbsIngested.ok) {
      setEditError(carbsIngested.error);
      return;
    }
    try {
      await updateActivity.mutateAsync({
        name: nameDraft,
        description: descriptionDraft,
        rpe: rpe.value,
        feel: feel.value,
        carbsUsedGrams: carbsUsed.value,
        carbsIngestedGrams: carbsIngested.value,
      });
      setEditing(false);
    } catch (caught) {
      setEditError(
        caught instanceof Error
          ? caught.message
          : "Could not save changes. Try again.",
      );
    }
  }

  if (detailQuery.isPending) {
    return <ActivityDetailSkeleton />;
  }

  if (detailQuery.isError) {
    if (
      detailQuery.error instanceof ApiClientError &&
      detailQuery.error.status === 404
    ) {
      return <NotFoundPanel />;
    }
    return (
      <DataError
        title="Could not load this activity"
        error={detailQuery.error}
        onRetry={() => void detailQuery.refetch()}
        isRetrying={detailQuery.isFetching}
      />
    );
  }

  if (!detail) {
    return <NotFoundPanel />;
  }

  const group = getSportGroup(detail.type);
  const dayKey = activityDay;
  const dateLabel = dayKey
    ? todayKey
      ? formatActivityDate(dayKey, todayKey)
      : formatDayLong(dayKey)
    : null;
  const timeLabel = getLocalTimeLabel(detail.startDateLocal);
  const sportLabel = detail.limited
    ? "Strava"
    : getSportLabel(detail.type);
  const isSaved = savedActivities.isSaved(detail.id);

  const badgeLabels: string[] = [];
  const subTypeLabel = formatIntervalType(detail.subType);
  if (subTypeLabel) badgeLabels.push(subTypeLabel);
  if (detail.race) badgeLabels.push("Race");
  if (detail.trainer) badgeLabels.push("Trainer");
  if (detail.commute) badgeLabels.push("Commute");
  const badges = [...new Set(badgeLabels)];

  const showStreamsSkeleton = enabled && streamsQuery.isPending;
  const showStreamsError = enabled && streamsQuery.isError;
  const showIntervalsSkeleton = enabled && intervalsQuery.isPending;
  const showIntervalsError = enabled && intervalsQuery.isError;

  function panelHasData(panel: ActivityStreamPanel): boolean {
    if (!streams) return false;
    switch (panel) {
      case "power":
        return seriesHasValues(streams.watts);
      case "heartrate":
        return seriesHasValues(streams.heartrate);
      case "speed":
        return seriesHasValues(streams.speed);
      case "cadence":
        return seriesHasValues(streams.cadence);
      case "elevation":
        return seriesHasValues(streams.altitude);
      case "temp":
        return seriesHasValues(streams.temp);
    }
  }

  /**
   * Pick the graph for a stat click. Stream panels win while streams load or
   * exist; otherwise the stat falls back to its trend graph when it has one.
   */
  function resolveStatGraph(stat: DetailStat): ResolvedGraph | null {
    const graph = stat.graph;
    if (!graph) return null;
    if (graph.kind === "trend") {
      return activityDay ? { kind: "trend", metric: graph.metric } : null;
    }
    if (graph.kind === "panel") {
      if (showStreamsSkeleton) return { kind: "focus", panel: graph.panel };
      if (hasStreams && panelHasData(graph.panel)) {
        return { kind: "focus", panel: graph.panel };
      }
      return graph.fallback && activityDay
        ? { kind: "trend", metric: graph.fallback }
        : null;
    }
    if (showStreamsSkeleton) return { kind: "focus", axis: graph.axis };
    if (graph.axis === "distance") {
      if (hasStreams && streams && buildDistanceAxis(streams)) {
        return { kind: "focus", axis: "distance" };
      }
    } else if (hasStreams) {
      return { kind: "focus", axis: "time" };
    }
    return graph.fallback && activityDay
      ? { kind: "trend", metric: graph.fallback }
      : null;
  }

  function openTrendForStat(
    stat: DetailStat,
    metric: ActivityTrendMetric,
    trigger?: HTMLElement | null,
  ) {
    const secondary =
      metric === "carbsUsed" && detail && (detail.carbsIngestedGrams ?? 0) > 0
        ? { secondaryMetric: "carbsIngested" as const, secondaryLabel: "CHO in" }
        : {};
    trendTriggerRef.current =
      trigger ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    setTrendTarget({ statLabel: stat.label, metric, ...secondary });
  }

  function handleUnlinkEvent() {
    if (!plannedEvent || plannedEvent.source !== "manual") return;
    clearEventActivityLink(plannedEvent.event.id);
  }

  function handleStatGraph(stat: DetailStat, trigger?: HTMLElement | null) {
    const target = resolveStatGraph(stat);
    if (!target) return;
    if (target.kind === "trend") {
      openTrendForStat(stat, target.metric, trigger);
      return;
    }
    focusIdRef.current += 1;
    setChartFocus({
      id: focusIdRef.current,
      ...(target.panel ? { panel: target.panel } : {}),
      ...(target.axis ? { axis: target.axis } : {}),
    });
    setActiveTab("timeline");
  }

  const tabs: { id: ActivityTab; label: string }[] = [
    { id: "timeline", label: "Timeline" },
    { id: "analysis", label: "Analysis" },
  ];
  if (splits.length > 0) tabs.push({ id: "splits", label: "Splits" });
  if (hasRoute || (weatherPoint && detail.startDate)) {
    tabs.push({ id: "route", label: hasRoute ? "Route" : "Weather" });
  }
  tabs.push({ id: "data", label: "Data" });
  const currentTab: ActivityTab = tabs.some((tab) => tab.id === activeTab)
    ? activeTab
    : "timeline";

  function showIntervalsTable() {
    setChartFocus(null);
    setActiveTab("timeline");
    window.requestAnimationFrame(() => {
      document
        .getElementById("intervals-heading")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function handleStripSelect(index: number) {
    setChartFocus(null);
    handleSelectInterval(index);
    setActiveTab("timeline");
  }

  const notesButton = (
    <button
      type="button"
      onClick={() => setNotesOpen((open) => !open)}
      aria-pressed={notesOpen}
      aria-controls="activity-notes-panel"
      className={buttonClassName({
        variant: notesOpen ? "tonal" : "ghost",
        size: "sm",
      })}
    >
      <StickyNote aria-hidden="true" className="size-4" />
      <span className="hidden sm:inline">Notes</span>
      <span className="sr-only sm:hidden">Notes</span>
    </button>
  );

  const navButtonClass = buttonClassName({
    variant: "ghost",
    size: "icon",
    className: "size-9 sm:size-8 text-muted hover:text-on-surface",
  });

  return (
    <div className="space-y-6 sm:space-y-8">
      <header className="rounded-2xl surface-3d p-5 shadow-panel sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/activities"
            className="-ml-2 inline-flex h-9 items-center gap-1.5 rounded-full px-2 text-sm font-medium text-muted transition-colors hover:bg-surface-muted hover:text-on-surface"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Activities
          </Link>

          <div className="flex flex-wrap items-center gap-1.5">
            {!detail.limited ? (
              <ActivityVisibilityMenu
                activityId={activityId}
                detail={detail}
                activityName={detail.name}
                activityDate={detail.startDateLocal ?? detail.startDate ?? ""}
                readOnly={readOnly}
              />
            ) : null}
            {!detail.limited ? (
              <button
                type="button"
                onClick={() =>
                  savedActivities.toggle(toSavedActivityDraftFromDetail(detail))
                }
                aria-pressed={isSaved}
                aria-label={
                  isSaved ? "Remove from saved activities" : "Save this activity"
                }
                className={buttonClassName({ variant: "outline", size: "sm" })}
              >
                <Bookmark
                  aria-hidden="true"
                  className={cn("size-4", isSaved && "fill-current")}
                />
                <span className="hidden sm:inline">
                  {isSaved ? "Saved" : "Save"}
                </span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void handleCopyLink()}
              aria-label={
                copyState === "copied" ? "Link copied" : "Copy link to this activity"
              }
              className={buttonClassName({ variant: "outline", size: "sm" })}
            >
              {copyState === "copied" ? (
                <Check aria-hidden="true" className="size-4" />
              ) : (
                <Link2 aria-hidden="true" className="size-4" />
              )}
              <span className="hidden sm:inline">
                {copyState === "copied"
                  ? "Link copied"
                  : copyState === "error"
                    ? "Copy failed"
                    : "Copy link"}
              </span>
            </button>
            {detail.limited ? notesButton : null}
          </div>
        </div>

        <span role="status" aria-live="polite" className="sr-only">
          {copyState === "copied"
            ? "Link copied to clipboard."
            : copyState === "error"
              ? "Could not copy link."
              : ""}
        </span>

        <div className="mt-5 flex items-start gap-4 sm:gap-5">
          <SportTile
            group={group}
            size="lg"
            muted={detail.limited}
            className="mt-1"
          />
          <div className="min-w-0 flex-1">
            {editing ? (
              <form
                onSubmit={(event) => void handleSaveEdit(event)}
                noValidate
                aria-label="Edit activity details"
                className="space-y-3"
              >
                <div>
                  <label
                    htmlFor="activity-edit-name"
                    className="block text-xs font-medium text-on-surface"
                  >
                    Activity name
                  </label>
                  <input
                    id="activity-edit-name"
                    type="text"
                    value={nameDraft}
                    onChange={(event) => setNameDraft(event.target.value)}
                    maxLength={ACTIVITY_NAME_MAX_LENGTH}
                    autoComplete="off"
                    className={inputClassName(false, "mt-1.5 h-10 w-full text-sm")}
                  />
                </div>
                <div>
                  <label
                    htmlFor="activity-edit-description"
                    className="block text-xs font-medium text-on-surface"
                  >
                    Description
                  </label>
                  <textarea
                    id="activity-edit-description"
                    value={descriptionDraft}
                    onChange={(event) => setDescriptionDraft(event.target.value)}
                    maxLength={ACTIVITY_DESCRIPTION_MAX_LENGTH}
                    rows={4}
                    placeholder="Add a short description for this activity."
                    className={inputClassName(
                      false,
                      "mt-1.5 min-h-24 w-full py-2 text-sm",
                    )}
                  />
                </div>
                <fieldset className="space-y-3 rounded-xl border border-outline bg-surface-muted/35 p-3.5">
                  <legend className="px-1 text-xs font-semibold text-on-surface">
                    Effort &amp; fuel
                  </legend>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="activity-edit-rpe"
                        className="block text-xs font-medium text-on-surface"
                      >
                        RPE{" "}
                        <span className="font-normal text-muted">(1–10)</span>
                      </label>
                      <select
                        id="activity-edit-rpe"
                        value={rpeDraft}
                        onChange={(event) => setRpeDraft(event.target.value)}
                        className={inputClassName(
                          false,
                          "mt-1.5 h-10 w-full text-sm",
                        )}
                      >
                        <option value="">Not set</option>
                        {RPE_OPTIONS.map((value) => (
                          <option key={value} value={value}>
                            {value}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="activity-edit-feel"
                        className="block text-xs font-medium text-on-surface"
                      >
                        Feel
                      </label>
                      <select
                        id="activity-edit-feel"
                        value={feelDraft}
                        onChange={(event) => setFeelDraft(event.target.value)}
                        className={inputClassName(
                          false,
                          "mt-1.5 h-10 w-full text-sm",
                        )}
                      >
                        <option value="">Not set</option>
                        {FEEL_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.value} · {option.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="activity-edit-carbs-used"
                        className="block text-xs font-medium text-on-surface"
                      >
                        CHO used (g)
                      </label>
                      <input
                        id="activity-edit-carbs-used"
                        type="number"
                        inputMode="numeric"
                        min="0"
                        max={ACTIVITY_EFFORT_MAX_GRAMS}
                        step="1"
                        value={carbsUsedDraft}
                        onChange={(event) =>
                          setCarbsUsedDraft(event.target.value)
                        }
                        placeholder="Grams"
                        className={inputClassName(
                          false,
                          "tnum mt-1.5 h-10 w-full text-sm",
                        )}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="activity-edit-carbs-ingested"
                        className="block text-xs font-medium text-on-surface"
                      >
                        CHO in (g)
                      </label>
                      <input
                        id="activity-edit-carbs-ingested"
                        type="number"
                        inputMode="numeric"
                        min="0"
                        max={ACTIVITY_EFFORT_MAX_GRAMS}
                        step="1"
                        value={carbsIngestedDraft}
                        onChange={(event) =>
                          setCarbsIngestedDraft(event.target.value)
                        }
                        placeholder="Grams eaten"
                        className={inputClassName(
                          false,
                          "tnum mt-1.5 h-10 w-full text-sm",
                        )}
                      />
                    </div>
                  </div>
                  <p className="text-[0.68rem] leading-relaxed text-muted">
                    Leave a field blank to hide it. Fitness, fatigue, and form
                    come from your training load on the activity day.
                  </p>
                </fieldset>
                {editError ? (
                  <InlineAlert tone="error">{editError}</InlineAlert>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="submit" size="sm" disabled={updateActivity.isPending}>
                    {updateActivity.isPending ? "Saving..." : "Save changes"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={cancelEdit}
                    disabled={updateActivity.isPending}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            ) : (
              <>
                <div className="flex min-w-0 items-start gap-1.5">
                  <h1 className="display-title min-w-0 break-words text-[1.6rem] leading-tight text-on-surface sm:text-[2rem]">
                    {detail.name}
                  </h1>
                  {!detail.limited && !readOnly ? (
                    <button
                      type="button"
                      onClick={openEdit}
                      aria-label="Edit activity details"
                      title="Edit activity details"
                      className={buttonClassName({
                        variant: "ghost",
                        size: "icon",
                        className:
                          "mt-0.5 size-9 shrink-0 text-muted hover:text-on-surface sm:mt-1 sm:size-8",
                      })}
                    >
                      <Pencil aria-hidden="true" className="size-3.5" />
                    </button>
                  ) : null}
                </div>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
                  {[dateLabel, timeLabel, sportLabel]
                    .filter((part): part is string => Boolean(part))
                    .map((part, index) => (
                      <span key={part} className="inline-flex items-center gap-2">
                        {index > 0 ? (
                          <span aria-hidden="true" className="text-outline-strong">
                            ·
                          </span>
                        ) : null}
                        <span className="tnum">{part}</span>
                      </span>
                    ))}
                  {detail.limited ? <LimitedBadge /> : null}
                  {badges.map((badge) => (
                    <span
                      key={badge}
                      className="rounded-md border border-outline bg-surface-muted px-1.5 py-0.5 text-[0.68rem] font-medium leading-none text-muted"
                    >
                      {badge}
                    </span>
                  ))}
                </p>
                {detail.description ? (
                  <p className="mt-3 max-w-3xl whitespace-pre-line text-sm leading-relaxed text-on-surface">
                    {detail.description}
                  </p>
                ) : !detail.limited && !readOnly ? (
                  <button
                    type="button"
                    onClick={openEdit}
                    className="-ml-2 mt-1.5 inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-sm font-medium text-muted transition-colors hover:bg-surface-muted hover:text-on-surface"
                  >
                    <Plus aria-hidden="true" className="size-3.5" />
                    Add description
                  </button>
                ) : null}
              </>
            )}
          </div>
        </div>

        {!detail.limited ? (
          <>
            <div className="mt-6 flex flex-wrap items-end gap-x-8 gap-y-4 sm:gap-x-10">
              <nav
                aria-label="Activity navigation"
                className="-ml-2 flex items-center gap-0.5 self-center"
              >
                {adjacent.previous ? (
                  <Link
                    href={`/activities/${encodeURIComponent(adjacent.previous.id)}`}
                    aria-label={`Previous activity: ${adjacent.previous.name}`}
                    title={`Previous: ${adjacent.previous.name}`}
                    className={navButtonClass}
                  >
                    <ChevronLeft aria-hidden="true" className="size-4" />
                  </Link>
                ) : (
                  <span
                    aria-disabled="true"
                    title="No older activity"
                    className={cn(navButtonClass, "pointer-events-none opacity-35")}
                  >
                    <ChevronLeft aria-hidden="true" className="size-4" />
                  </span>
                )}
                {adjacent.next ? (
                  <Link
                    href={`/activities/${encodeURIComponent(adjacent.next.id)}`}
                    aria-label={`Next activity: ${adjacent.next.name}`}
                    title={`Next: ${adjacent.next.name}`}
                    className={navButtonClass}
                  >
                    <ChevronRight aria-hidden="true" className="size-4" />
                  </Link>
                ) : (
                  <span
                    aria-disabled="true"
                    title="No newer activity"
                    className={cn(navButtonClass, "pointer-events-none opacity-35")}
                  >
                    <ChevronRight aria-hidden="true" className="size-4" />
                  </span>
                )}
              </nav>
              {headerStats.map((stat) => {
                const graphable = resolveStatGraph(stat) !== null;
                const content = (
                  <>
                    <span className="block text-left text-xs font-medium text-muted">
                      {stat.label}
                    </span>
                    <span className="display-number mt-1 block whitespace-nowrap text-left text-[1.35rem] leading-none text-on-surface sm:text-[1.6rem]">
                      {stat.value}
                    </span>
                  </>
                );
                return graphable ? (
                  <button
                    key={stat.label}
                    type="button"
                    onClick={(event) =>
                      handleStatGraph(stat, event.currentTarget)
                    }
                    title={`Open ${stat.label} graph`}
                    className="group -mx-2 min-h-11 min-w-0 rounded-xl px-2 py-1.5 text-left transition-colors duration-150 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-0 sm:py-1"
                  >
                    {content}
                    <span className="sr-only">Open {stat.label} graph</span>
                  </button>
                ) : (
                  <div
                    key={stat.label}
                    className="-mx-2 min-w-0 px-2 py-1.5 sm:py-1"
                  >
                    {content}
                  </div>
                );
              })}
            </div>

            {effortStats.length > 0 ? (
              <div className="mt-5 border-t border-outline/70 pt-3.5">
                <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
                    <Flame aria-hidden="true" className="size-3.5 shrink-0" />
                    Effort &amp; fuel
                  </span>
                  {effortStats.map((stat) => {
                    const graphable = resolveStatGraph(stat) !== null;
                    const content = (
                      <>
                        <span className="text-xs font-medium text-muted">
                          {stat.label}
                        </span>
                        <span className="inline-flex items-baseline gap-1">
                          <span className="tnum text-sm font-semibold text-on-surface">
                            {stat.value}
                          </span>
                          {stat.hint ? (
                            <span className="hidden text-[0.68rem] text-muted sm:inline">
                              {stat.hint}
                            </span>
                          ) : null}
                        </span>
                      </>
                    );
                    return graphable ? (
                      <button
                        key={stat.label}
                        type="button"
                        onClick={(event) =>
                          handleStatGraph(stat, event.currentTarget)
                        }
                        title={`Open ${stat.label} graph`}
                        className="group inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 py-1 transition-colors duration-150 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-0"
                      >
                        {content}
                        <span className="sr-only">
                          Open {stat.label} graph
                        </span>
                      </button>
                    ) : (
                      <div
                        key={stat.label}
                        className="inline-flex min-w-0 items-center gap-1.5 px-2 py-1"
                      >
                        {content}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {plannedComparison ? (
              <section
                aria-label="Planned vs actual"
                className="mt-5 rounded-xl border border-outline bg-surface-muted/40 px-4 py-3"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
                    <Target aria-hidden="true" className="size-3.5 shrink-0" />
                    Planned vs actual
                  </span>
                  <span className="text-sm font-semibold text-on-surface">
                    {plannedComparison.eventName}
                  </span>
                  {plannedComparison.source === "manual" ? (
                    <>
                      <span className="rounded-md border border-outline bg-surface px-1.5 py-0.5 text-[0.65rem] font-medium leading-none text-muted">
                        Linked by you
                      </span>
                      <button
                        type="button"
                        onClick={handleUnlinkEvent}
                        aria-label={`Unlink this activity from ${plannedComparison.eventName}`}
                        className="ml-auto inline-flex h-10 items-center gap-1 rounded-lg border border-outline-strong bg-surface px-2.5 text-xs font-medium text-on-surface transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:h-9"
                      >
                        <Unlink aria-hidden="true" className="size-3.5" />
                        Unlink
                      </button>
                    </>
                  ) : null}
                </div>
                {plannedComparison.rows.length > 0 ? (
                  <dl className="mt-2.5 flex flex-wrap gap-x-8 gap-y-2.5">
                    {plannedComparison.rows.map((row) => (
                      <div key={row.label} className="min-w-0">
                        <dt className="text-[0.68rem] font-medium text-muted">
                          {row.label}
                        </dt>
                        <dd className="tnum mt-0.5 text-sm text-on-surface">
                          <span className="font-semibold">{row.actual}</span>
                          <span className="text-muted"> / {row.planned}</span>
                          {row.percent !== null ? (
                            <span className="ml-1.5 text-xs text-muted">
                              {row.percent}%
                            </span>
                          ) : null}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="mt-1.5 text-xs text-muted">
                    This event has no time, distance, or load target.
                  </p>
                )}
              </section>
            ) : null}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-b border-outline pb-3">
              <button
                type="button"
                onClick={() =>
                  setFieldsOpen(
                    (open) =>
                      !(open ?? window.matchMedia("(min-width: 768px)").matches),
                  )
                }
                aria-expanded={fieldsOpen ?? undefined}
                aria-controls="activity-all-fields"
                className="-ml-2 inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-sm font-medium text-on-surface transition-colors hover:bg-surface-muted"
              >
                All fields
                <ChevronDown
                  aria-hidden="true"
                  className={cn(
                    "size-4 text-muted transition-transform duration-150",
                    fieldsOpen === null
                      ? "md:rotate-180"
                      : fieldsOpen && "rotate-180",
                  )}
                />
              </button>
              {detail.deviceName ? (
                <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted">
                  <Watch aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="truncate">{detail.deviceName}</span>
                </span>
              ) : null}
            </div>

            <div
              className={cn(
                "pt-5",
                fieldsOpen === null ? "hidden md:block" : !fieldsOpen && "hidden",
              )}
            >
              <ActivityAllFields
                id="activity-all-fields"
                groups={statGroups}
                onSelectStat={handleStatGraph}
                isStatGraphable={(stat) => resolveStatGraph(stat) !== null}
              />
            </div>

            {enabled && intervals.length > 0 ? (
              <div
                className={
                  fieldsOpen === null ? "mt-4 md:mt-7" : fieldsOpen ? "mt-7" : "mt-4"
                }
              >
                <ActivityIntervalStrip
                  intervals={intervals}
                  selectedIndex={safeSelectedIndex}
                  onSelect={handleStripSelect}
                  onShowAll={showIntervalsTable}
                />
              </div>
            ) : null}
          </>
        ) : null}
      </header>

      <div
        className={cn(
          "grid gap-6",
          notesOpen &&
            "xl:grid-cols-[minmax(0,1fr)_22rem] 2xl:grid-cols-[minmax(0,1fr)_25rem] xl:items-start",
        )}
      >
        {notesOpen ? (
          <aside
            id="activity-notes-panel"
            className="order-first min-w-0 xl:order-last xl:sticky xl:top-6"
          >
            <ActivityNotesPanel
              activityId={activityId}
              activityName={detail.name}
              activityDate={detail.startDateLocal ?? detail.startDate ?? ""}
              readOnly={readOnly}
              onClose={() => setNotesOpen(false)}
            />
          </aside>
        ) : null}

        <div className="min-w-0 space-y-6">
          {detail.limited ? (
            <section
              aria-labelledby="limited-heading"
              className="rounded-xl border border-dashed border-outline-strong bg-surface p-6 shadow-panel sm:p-8"
            >
              <div className="min-w-0">
                <h2
                  id="limited-heading"
                  className="display-title text-[1.5rem] text-on-surface"
                >
                  Strava keeps this activity private
                </h2>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                  intervals.icu shares only a limited entry for Strava activities.
                </p>
                <div className="mt-5 flex flex-wrap gap-3">
                  <Link
                    href="/activities"
                    className={buttonClassName({ variant: "outline" })}
                  >
                    Back to activities
                  </Link>
                </div>
              </div>
            </section>
          ) : (
            <>
              <div className="flex items-end justify-between gap-3 border-b border-outline">
                <div
                  role="tablist"
                  aria-label="Activity sections"
                  className="-mb-px flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none]"
                >
                  {tabs.map((tab) => {
                    const selected = tab.id === currentTab;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        id={`activity-tab-${tab.id}`}
                        aria-selected={selected}
                        aria-controls={`activity-tabpanel-${tab.id}`}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => {
                          setChartFocus(null);
                          setActiveTab(tab.id);
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") {
                            return;
                          }
                          event.preventDefault();
                          const index = tabs.findIndex((item) => item.id === currentTab);
                          const step = event.key === "ArrowRight" ? 1 : -1;
                          const next = tabs[(index + step + tabs.length) % tabs.length];
                          if (next) {
                            setChartFocus(null);
                            setActiveTab(next.id);
                            document.getElementById(`activity-tab-${next.id}`)?.focus();
                          }
                        }}
                        className={cn(
                          "h-11 shrink-0 border-b-2 px-3 text-sm font-medium transition-colors",
                          selected
                            ? "border-on-surface text-on-surface"
                            : "border-transparent text-muted hover:text-on-surface",
                        )}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
                <div className="shrink-0 pb-1.5">{notesButton}</div>
              </div>

              <div
                role="tabpanel"
                id={`activity-tabpanel-${currentTab}`}
                aria-labelledby={`activity-tab-${currentTab}`}
                className="space-y-6"
              >
                {currentTab === "timeline" ? (
                  <>
                    {showStreamsSkeleton ? (
                      <div
                        aria-busy="true"
                        aria-label="Loading stream charts"
                        className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
                      >
                        <span className="sr-only">Loading stream charts...</span>
                        <div aria-hidden="true">
                          <Skeleton className="h-12 w-full" rounded="2xl" />
                          <div className="mt-4 space-y-4">
                            {Array.from({ length: 3 }, (_, index) => (
                              <Skeleton key={index} className="h-28 w-full" rounded="2xl" />
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : showStreamsError ? (
                      <section
                        aria-label="Stream data error"
                        className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
                      >
                        <SectionError
                          title="Stream data could not load"
                          error={streamsQuery.error}
                          onRetry={() => void streamsQuery.refetch()}
                          isRetrying={streamsQuery.isFetching}
                        />
                      </section>
                    ) : hasStreams && streams ? (
                      <section
                        aria-label="Stream charts"
                        className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
                      >
                        <ActivityChart
                          streams={streams}
                          group={group}
                          unitSystem={unitSystem}
                          syncKey={`activity-streams-${activityId}`}
                          cursorIndex={cursorIndex}
                          onCursorIndexChange={setCursorIndex}
                          highlightRange={highlightRange}
                          highlightLabel={highlightLabel}
                          onClearHighlight={handleClearHighlight}
                          focusRequest={chartFocus}
                        />
                      </section>
                    ) : enabled ? (
                      <section
                        aria-label="No stream data"
                        className="rounded-xl border border-dashed border-outline-strong bg-surface px-5 py-5 sm:px-6"
                      >
                        <h2 className="text-sm font-semibold text-on-surface">
                          No stream data recorded
                        </h2>
                        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
                          Charts, the route map, and splits are not available.
                          Fields above come from the activity summary.
                        </p>
                      </section>
                    ) : null}

                    {showIntervalsSkeleton ? <IntervalsSkeleton /> : null}

                    {showIntervalsError ? (
                      <section
                        aria-label="Intervals error"
                        className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
                      >
                        <SectionError
                          title="Intervals could not load"
                          error={intervalsQuery.error}
                          onRetry={() => void intervalsQuery.refetch()}
                          isRetrying={intervalsQuery.isFetching}
                        />
                      </section>
                    ) : null}

                    {enabled &&
                    (watchIntervals.length > 0 || autoIntervals.length > 0) ? (
                      <section
                        aria-labelledby="intervals-heading"
                        className="scroll-mt-24 rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
                      >
                        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0">
                            <h2
                              id="intervals-heading"
                              className="display-title scroll-mt-24 text-[1.35rem] text-on-surface"
                            >
                              Intervals
                            </h2>
                            <p className="mt-0.5 text-xs text-muted">
                              {effectiveIntervalSource === "auto"
                                ? "Grouped from power, pace, and heart rate."
                                : "Intervals recorded on your watch."}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span id="intervals-source-label" className="sr-only">
                              Interval source
                            </span>
                            <SegmentedControl
                              name="intervals-source"
                              value={effectiveIntervalSource}
                              options={INTERVAL_SOURCE_OPTIONS}
                              onChange={handleIntervalSourceChange}
                              labelledBy="intervals-source-label"
                            />
                            {safeSelectedIndex !== null ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={handleClearHighlight}
                              >
                                Clear highlight
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        {intervals.length > 0 ? (
                          <ActivityIntervals
                            intervals={intervals}
                            selectedIndex={safeSelectedIndex}
                            onSelect={handleSelectInterval}
                            unitSystem={unitSystem}
                            group={group}
                          />
                        ) : (
                          <p className="rounded-xl border border-dashed border-outline-strong bg-surface px-4 py-4 text-sm text-muted">
                            No watch intervals were recorded for this activity.
                            Switch to Auto intervals to group the stream.
                          </p>
                        )}
                      </section>
                    ) : null}
                  </>
                ) : null}

                {currentTab === "analysis" ? (
                  <>
                    <ActivityAnalytics
                      detail={detail}
                      streams={streams}
                      group={group}
                      unitSystem={unitSystem}
                      streamsLoading={enabled && streamsQuery.isPending}
                    />
                    {enabled ? (
                      <ActivityZonesPace
                        zoneSets={detail.zoneSets}
                        streams={streams}
                        unitSystem={unitSystem}
                        group={group}
                      />
                    ) : null}
                  </>
                ) : null}

                {currentTab === "splits" && splits.length > 0 ? (
                  <section
                    aria-label="Splits"
                    className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
                  >
                    <ActivitySplits splits={splits} unitSystem={unitSystem} />
                  </section>
                ) : null}

                {currentTab === "route" ? (
                  <>
                    {enabled && streams && hasRoute ? (
                      <section
                        aria-label="Route map"
                        className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
                      >
                        <ActivityMap
                          streams={streams}
                          cursorIndex={cursorIndex}
                          highlightRange={highlightRange}
                        />
                      </section>
                    ) : null}
                    {weatherPoint && detail.startDate ? (
                      <ActivityWeatherCard
                        activityId={activityId}
                        latitude={weatherPoint.latitude}
                        longitude={weatherPoint.longitude}
                        at={detail.startDate}
                        unitSystem={unitSystem}
                      />
                    ) : null}
                  </>
                ) : null}

                {currentTab === "data" ? (
                  <>
                    {hasStreams && streams ? (
                      <ActivityCustomMetricsPanel detail={detail} />
                    ) : null}
                    {enabled && streams && hasStreams ? (
                      <ActivityOverlayPanel
                        activity={detail}
                        streams={streams}
                        unitSystem={unitSystem}
                      />
                    ) : null}
                    <ActivityGearCard activity={detail} />
                  </>
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>

      {trendTarget && statsDetail && activityDay ? (
        <ActivityStatGraphDialog
          statLabel={trendTarget.statLabel}
          primaryMetric={trendTarget.metric}
          secondaryMetric={trendTarget.secondaryMetric ?? null}
          secondaryLabel={trendTarget.secondaryLabel ?? null}
          current={statsDetail}
          history={trendHistory}
          loading={trendLoading}
          error={trendError}
          onRetry={() => {
            void trendHistoryQuery.refetch();
            if (trendUsesWellness) void trendWellnessQuery.refetch();
          }}
          rangeDays={trendDays}
          onRangeChange={setTrendDays}
          returnFocusRef={trendTriggerRef}
          unitSystem={unitSystem}
          group={group}
          onClose={() => setTrendTarget(null)}
        />
      ) : null}
    </div>
  );
}
