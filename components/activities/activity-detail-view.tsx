"use client";

import { useEffect, useMemo, useRef, useState } from "react";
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
  SlidersHorizontal,
  StickyNote,
  Target,
  Unlink,
  Watch,
} from "lucide-react";
import { ActivityAllFields } from "@/components/activities/activity-all-fields";
import {
  ActivityClimbs,
  type ClimbSelection,
} from "@/components/activities/activity-climbs";
import { ActivityStatGraphDialog } from "@/components/activities/activity-stat-graph-dialog";
import { ActivityClassicCharts } from "@/components/activities/activity-classic-charts";
import { ActivityLapsPanel } from "@/components/activities/activity-laps-panel";
import { ActivityPowerAnalysis } from "@/components/activities/activity-power-analysis";
import type { ActivityChartFocusRequest } from "@/components/activities/activity-chart";
import { ActivityIntervalStrip } from "@/components/activities/activity-interval-strip";
import { ActivityCustomMetricsPanel } from "@/components/activities/activity-custom-metrics-panel";
import { ActivityNotesPanel } from "@/components/activities/activity-notes-panel";
import { ActivityVisibilityMenu } from "@/components/activities/activity-visibility-menu";
import { ActivityIntervals } from "@/components/activities/activity-intervals";
import { ActivityOverlayPanel } from "@/components/activities/activity-overlay-panel";
import { ActivityGearCard } from "@/components/activities/activity-gear-card";
import { ActivityGearMenu } from "@/components/activities/activity-gear-menu";
import { ActivitySplits } from "@/components/activities/activity-splits";
import { ActivityWeatherCard } from "@/components/activities/activity-weather-card";
import { ActivityWeatherAnalysis } from "@/components/activities/activity-weather-analysis";
import { ActivityZonesPace } from "@/components/activities/activity-zones";
import { ActivityCustomPanels } from "@/components/activities/activity-custom-panels";
import { ActivityLayoutSettings } from "@/components/activities/activity-layout-settings";
import { ActivityStreamCsvPanel } from "@/components/activities/activity-stream-csv-panel";
import { ActivityStreamZones } from "@/components/activities/activity-stream-zones";
import { DataError } from "@/components/app/data-error";
import { usePreferences } from "@/components/providers/preferences-provider";
import { LabGate } from "@/components/ui/lab-gate";
import { Button, buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import {
  slidingIndicatorClassName,
  useSlidingIndicator,
} from "@/components/ui/pill-tabs";
import { LimitedBadge } from "@/components/ui/limited-badge";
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
import { useActivityLayout } from "@/hooks/use-activity-layout";
import { useStreamOverrides } from "@/hooks/use-stream-overrides";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { ApiClientError, apiJson } from "@/lib/api-client";
import {
  ACTIVITY_STAT_EDIT_LIMITS,
  sameStatEdits,
  type ActivityStatEdits,
  type ActivityStatKey,
} from "@/lib/activity-stat-edits";
import { toShareItem } from "@/hooks/use-coach-activity-share";
import { parseDurationInput } from "@/lib/tools";
import {
  displayDistanceToMeters,
  distanceUnitLabel,
  METERS_PER_FOOT,
  metersToDisplayDistance,
  type UnitSystem,
} from "@/lib/units";
import { computeAerobicDecoupling } from "@/lib/activity-analytics";
import {
  applyStatLayout,
  chartSportForGroup,
  resolveSportChartLayout,
  summaryStatValueClass,
  summaryStatsClass,
} from "@/lib/activity-layout";
import {
  channelSeriesFor,
  missingCoreChannels,
} from "@/lib/activity-channels";
import { analyzeClimbs } from "@/lib/climb-score";
import type { ResolvedLap } from "@/lib/custom-laps";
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
import type { ActivityDetail } from "@/lib/intervals/types";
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
      className="rounded-2xl surface-3d p-6 shadow-panel sm:p-8"
    >
      <span className="sr-only">Loading activity analytics...</span>
      <Skeleton className="h-5 w-36" rounded="md" />
      <div className="mt-4 grid gap-2 sm:grid-cols-3">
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

type ActivityTab =
  | "timeline"
  | "analysis"
  | "splits"
  | "route"
  | "data"
  | "custom";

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

type StatEditField = {
  key: ActivityStatKey;
  label: string;
  kind: "distance" | "duration" | "elevation" | "number";
  unit?: string;
};

/** Stats the athlete can correct while editing, in display order. */
const STAT_EDIT_FIELDS: readonly StatEditField[] = [
  { key: "distanceMeters", label: "Distance", kind: "distance" },
  { key: "movingTimeSeconds", label: "Moving time", kind: "duration" },
  { key: "elapsedTimeSeconds", label: "Elapsed time", kind: "duration" },
  { key: "averageHeartRate", label: "Avg HR", kind: "number", unit: "bpm" },
  { key: "maxHeartRate", label: "Max HR", kind: "number", unit: "bpm" },
  { key: "elevationGainMeters", label: "Elevation", kind: "elevation" },
  { key: "averageWatts", label: "Avg power", kind: "number", unit: "W" },
  { key: "averageCadence", label: "Cadence", kind: "number" },
  { key: "calories", label: "Calories", kind: "number", unit: "kcal" },
  { key: "trainingLoad", label: "Load", kind: "number" },
];

type StatDrafts = Record<ActivityStatKey, string>;

function clockFromSeconds(total: number): string {
  const seconds = Math.round(total);
  const h = Math.floor(seconds / 3_600);
  const m = Math.floor((seconds % 3_600) / 60);
  const s = seconds % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function statToDraft(
  field: StatEditField,
  value: number | null | undefined,
  unitSystem: UnitSystem,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "";
  }
  switch (field.kind) {
    case "distance":
      return String(
        Number(metersToDisplayDistance(value, unitSystem).toFixed(2)),
      );
    case "duration":
      return clockFromSeconds(value);
    case "elevation":
      return String(
        Math.round(unitSystem === "imperial" ? value / METERS_PER_FOOT : value),
      );
    default:
      return String(Math.round(value));
  }
}

function draftToStat(
  field: StatEditField,
  text: string,
  unitSystem: UnitSystem,
): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = text.trim().replace(",", ".");
  if (field.kind === "duration") {
    const seconds = parseDurationInput(trimmed);
    return seconds === null
      ? { ok: false, error: `${field.label} needs a time like 1:05:30.` }
      : { ok: true, value: Math.round(seconds) };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return { ok: false, error: `${field.label} needs a number.` };
  }
  let value = parsed;
  if (field.kind === "distance") {
    value = displayDistanceToMeters(parsed, unitSystem);
  } else if (field.kind === "elevation") {
    value = unitSystem === "imperial" ? parsed * METERS_PER_FOOT : parsed;
  }
  if (value > ACTIVITY_STAT_EDIT_LIMITS[field.key]) {
    return { ok: false, error: `${field.label} is too large.` };
  }
  return {
    ok: true,
    value: field.kind === "distance" ? Math.round(value * 10) / 10 : Math.round(value),
  };
}

function statDraftsFromDetail(
  detail: ActivityDetail,
  unitSystem: UnitSystem,
): StatDrafts {
  const out = {} as StatDrafts;
  for (const field of STAT_EDIT_FIELDS) {
    out[field.key] = statToDraft(
      field,
      (detail as unknown as Record<string, number | null | undefined>)[
        field.key
      ],
      unitSystem,
    );
  }
  return out;
}

type ActivityEditDrafts = {
  name: string;
  description: string;
  rpe: string;
  feel: string;
  carbsUsed: string;
  carbsIngested: string;
  /** Stat inputs, in display units. */
  stats: StatDrafts;
  /** Stat inputs as they were when editing started. */
  statsBaseline: StatDrafts;
  /** Stat edits saved before this edit session. */
  statEditsBase: ActivityStatEdits | null;
  /** True once any stat input changed, so a reverted stat still saves. */
  statsTouched: boolean;
  unitSystem: UnitSystem;
};

type ActivityEditPayload = {
  name: string;
  description: string;
  rpe: number | null;
  feel: number | null;
  carbsUsedGrams: number | null;
  carbsIngestedGrams: number | null;
  stats?: ActivityStatEdits;
};

type EditSaveState = "idle" | "saving" | "saved" | "error";

const ACTIVITY_AUTOSAVE_DELAY_MS = 600;

/** Effort values edited inline; fitness, fatigue and form stay read-only. */
const EDITABLE_EFFORT_LABELS = new Set(["RPE", "Feel", "CHO", "CHO in"]);

/** Text-like input that keeps the page look and adds one line underneath. */
const INLINE_EDIT_CONTROL_CLASS =
  "rounded-none border-0 border-b border-outline-strong bg-transparent px-0 pb-0.5 text-sm font-semibold text-on-surface outline-none transition-colors duration-150 focus:border-primary";

function draftsFromDetail(
  detail: ActivityDetail,
  unitSystem: UnitSystem,
): ActivityEditDrafts {
  const stats = statDraftsFromDetail(detail, unitSystem);
  return {
    stats,
    statsBaseline: stats,
    statEditsBase: detail.statEdits ?? null,
    statsTouched: false,
    unitSystem,
    name: detail.name,
    description: detail.description ?? "",
    rpe: detail.rpe !== null ? String(Math.round(detail.rpe)) : "",
    feel: detail.feel !== null ? String(Math.round(detail.feel)) : "",
    carbsUsed:
      detail.carbsUsedGrams !== null
        ? String(Math.round(detail.carbsUsedGrams))
        : "",
    carbsIngested:
      detail.carbsIngestedGrams !== null
        ? String(Math.round(detail.carbsIngestedGrams))
        : "",
  };
}

function buildEditPayload(
  drafts: ActivityEditDrafts,
): { ok: true; payload: ActivityEditPayload } | { ok: false; error: string } {
  const name = drafts.name.trim();
  if (!name) return { ok: false, error: "Add a name for this activity." };
  const rpe = parseEffortInteger(drafts.rpe, "RPE", 1, 10);
  if (!rpe.ok) return rpe;
  const feel = parseEffortInteger(drafts.feel, "Feel", 1, 5);
  if (!feel.ok) return feel;
  const carbsUsed = parseEffortInteger(
    drafts.carbsUsed,
    "CHO used",
    0,
    ACTIVITY_EFFORT_MAX_GRAMS,
  );
  if (!carbsUsed.ok) return carbsUsed;
  const carbsIngested = parseEffortInteger(
    drafts.carbsIngested,
    "CHO in",
    0,
    ACTIVITY_EFFORT_MAX_GRAMS,
  );
  if (!carbsIngested.ok) return carbsIngested;
  // Start from the saved stat edits and apply only the inputs changed here.
  // An emptied input goes back to the recorded value.
  const stats: ActivityStatEdits = { ...(drafts.statEditsBase ?? {}) };
  for (const field of STAT_EDIT_FIELDS) {
    const text = drafts.stats[field.key];
    if (text === drafts.statsBaseline[field.key]) continue;
    if (!text.trim()) {
      delete stats[field.key];
      continue;
    }
    const parsed = draftToStat(field, text, drafts.unitSystem);
    if (!parsed.ok) return parsed;
    stats[field.key] = parsed.value;
  }
  const sendStats =
    drafts.statsTouched || !sameStatEdits(stats, drafts.statEditsBase);
  return {
    ok: true,
    payload: {
      name,
      description: drafts.description.trim(),
      rpe: rpe.value,
      feel: feel.value,
      carbsUsedGrams: carbsUsed.value,
      carbsIngestedGrams: carbsIngested.value,
      ...(sendStats ? { stats } : {}),
    },
  };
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
        <div className="rounded-2xl surface-3d p-6 shadow-panel sm:p-8">
          <div className="flex items-center justify-between gap-4">
            <Skeleton className="h-4 w-24" rounded="md" />
            <div className="flex gap-2">
              <Skeleton className="h-9 w-20" rounded="full" />
              <Skeleton className="h-9 w-28" rounded="full" />
            </div>
          </div>
          <div className="mt-6 flex items-start gap-4">
            <Skeleton className="size-12 shrink-0" rounded="2xl" />
            <div className="min-w-0 flex-1">
              <Skeleton className="h-8 w-64 max-w-full" rounded="md" />
              <Skeleton className="mt-2 h-4 w-48 max-w-full" rounded="md" />
            </div>
          </div>
          <div className="mt-8 flex flex-wrap gap-x-10 gap-y-4">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index}>
                <Skeleton className="h-3 w-14" rounded="md" />
                <Skeleton className="mt-2 h-8 w-20" rounded="md" />
              </div>
            ))}
          </div>
          <div className="mt-6 border-b border-outline pb-4">
            <Skeleton className="h-4 w-20" rounded="md" />
          </div>
        </div>
        <div className="flex gap-4 border-b border-outline pb-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-4 w-16" rounded="md" />
          ))}
        </div>
        <div className="rounded-2xl surface-3d p-6 shadow-panel sm:p-8">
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
  const needsReconnect =
    error instanceof ApiClientError &&
    (error.status === 401 ||
      error.code === "reauth_required" ||
      error.code === "fitbit_reauth_required" ||
      error.code === "coros_reauth_required");
  const isWearableReconnect =
    error instanceof ApiClientError &&
    (error.code === "fitbit_reauth_required" ||
      error.code === "coros_reauth_required");
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[color-mix(in_oklab,var(--error)_35%,transparent)] bg-error-container/60 p-4 text-sm text-on-error-container"
    >
      <span>
        <span className="font-semibold">{title}.</span> {error.message}
      </span>
      {needsReconnect ? (
        <Link
          href={isWearableReconnect ? "/settings#connections-heading" : "/"}
          className="inline-flex items-center gap-2 rounded-lg border border-current/30 px-4 py-2 text-xs font-semibold transition-colors hover:bg-error-container/50"
        >
          {isWearableReconnect ? "Open Settings" : "Reconnect"}
        </Link>
      ) : (
        <button
          type="button"
          onClick={onRetry}
          disabled={isRetrying}
          className="inline-flex items-center gap-2 rounded-lg border border-current/30 px-4 py-2 text-xs font-semibold transition-colors hover:bg-error-container/50 disabled:opacity-60"
        >
          {isRetrying ? (
            <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
          ) : (
            <RefreshCw aria-hidden="true" className="size-4" />
          )}
          Try again
        </button>
      )}
    </div>
  );
}

function IntervalsSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading intervals"
      className="rounded-2xl surface-3d p-6 shadow-panel sm:p-8"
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
        className="display-title text-balance text-2xl leading-tight text-on-surface sm:text-4xl"
      >
        Activity not found
      </h1>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
        This activity does not exist or is not visible to the connected
        intervals.icu account.
      </p>
      <div className="mt-6 flex flex-wrap gap-4">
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

function ActivitySectionTabs({
  tabs,
  currentTab,
  onSelect,
}: {
  tabs: readonly { id: ActivityTab; label: string }[];
  currentTab: ActivityTab;
  onSelect: (id: ActivityTab) => void;
}) {
  const { trackRef, indicatorRef, itemRefs } = useSlidingIndicator(
    currentTab,
    tabs.map((tab) => tab.id),
    { matchHeight: false },
  );
  return (
    <div
      role="tablist"
      aria-label="Activity sections"
      className="-mb-px flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none]"
    >
      <div ref={trackRef} className="relative flex min-w-0 items-center gap-1">
        <span
          ref={indicatorRef}
          aria-hidden="true"
          className={cn(
            "bottom-0 h-0.5 rounded-full bg-on-surface",
            slidingIndicatorClassName,
          )}
        />
        {tabs.map((tab) => {
          const selected = tab.id === currentTab;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                itemRefs.current[tab.id] = node;
              }}
              type="button"
              role="tab"
              id={`activity-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls={`activity-tabpanel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => onSelect(tab.id)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") {
                  return;
                }
                event.preventDefault();
                const index = tabs.findIndex(
                  (item) => item.id === currentTab,
                );
                const step = event.key === "ArrowRight" ? 1 : -1;
                const next = tabs[(index + step + tabs.length) % tabs.length];
                if (next) {
                  onSelect(next.id);
                  document.getElementById(`activity-tab-${next.id}`)?.focus();
                }
              }}
              className={cn(
                "relative z-10 h-12 shrink-0 px-2 text-sm font-medium transition-colors",
                selected
                  ? "text-on-surface"
                  : "text-muted hover:text-on-surface",
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
    </div>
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
  const { preferences } = usePreferences();
  const { layout } = useActivityLayout();
  const { effectiveStreams } = useStreamOverrides(activityId);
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
  const [selectedClimb, setSelectedClimb] = useState<ClimbSelection | null>(
    null,
  );
  const [selectedLap, setSelectedLap] = useState<ResolvedLap | null>(null);
  const [cursorIndex, setCursorIndex] = useState<number | null>(null);
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const copyTimerRef = useRef<number | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ActivityTab>("timeline");
  // null = not toggled yet: All fields start open from the md breakpoint
  // (CSS decides, so server and client render the same markup).
  const [fieldsOpen, setFieldsOpen] = useState<boolean | null>(null);
  const [drafts, setDrafts] = useState<ActivityEditDrafts | null>(null);
  const [saveState, setSaveState] = useState<EditSaveState>("idle");
  const [editError, setEditError] = useState<string | null>(null);
  const draftsRef = useRef<ActivityEditDrafts | null>(null);
  const lastSavedRef = useRef("");
  const saveTimerRef = useRef<number | null>(null);
  const inFlightSaveRef = useRef<Promise<boolean> | null>(null);
  const queuedSaveRef = useRef<{
    payload: ActivityEditPayload;
    serialized: string;
  } | null>(null);
  const editFocusRef = useRef<"name" | "description">("name");
  const nameInputRef = useRef<HTMLInputElement>(null);
  const descriptionInputRef = useRef<HTMLTextAreaElement>(null);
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
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    },
    [],
  );

  const editing = drafts !== null;

  // Put the cursor on the field that opened editing.
  useEffect(() => {
    if (!editing) return;
    const target =
      editFocusRef.current === "description"
        ? descriptionInputRef.current
        : nameInputRef.current;
    target?.focus({ preventScroll: true });
  }, [editing]);

  const originalStreams = streamsQuery.data ?? null;
  // CSV stream edits on this device override the provider data everywhere.
  const streams = effectiveStreams(originalStreams);
  const visiblePanels = preferences.betaFeatures ? layout.panels : [];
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
  const climbs = useMemo(
    () => (streams ? (analyzeClimbs(streams)?.climbs ?? []) : []),
    [streams],
  );
  const chartSport = chartSportForGroup(getSportGroup(detail?.type));
  const sportChartLayout = useMemo(
    () => resolveSportChartLayout(layout, chartSport),
    [chartSport, layout],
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
  const headerLabels = useMemo(
    () => headerStats.map((stat) => stat.label),
    [headerStats],
  );
  const displayedHeaderStats = useMemo(
    () => applyStatLayout(headerStats, layout),
    [headerStats, layout],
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
  const highlightRange = useMemo<[number, number] | null>(() => {
    if (selectedClimb) {
      return [selectedClimb.startIndex, selectedClimb.endIndex];
    }
    if (selectedLap) {
      return [selectedLap.startIndex, selectedLap.endIndex];
    }
    return selectedInterval && streams
      ? resolveIntervalRange(selectedInterval, streams)
      : null;
  }, [selectedClimb, selectedInterval, selectedLap, streams]);
  const highlightLabel = selectedClimb
    ? `climb ${selectedClimb.index + 1}`
    : selectedLap
      ? `lap ${selectedLap.label}`
      : selectedInterval && safeSelectedIndex !== null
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
    setSelectedClimb(null);
    setSelectedLap(null);
    setSelectedIntervalIndex((previous) =>
      previous === index ? null : index,
    );
  }

  function handleSelectClimb(selection: ClimbSelection) {
    setSelectedIntervalIndex(null);
    setSelectedLap(null);
    setSelectedClimb((previous) =>
      previous && previous.index === selection.index ? null : selection,
    );
  }

  function handleIntervalSourceChange(next: IntervalSource) {
    setIntervalSource(next);
    setSelectedIntervalIndex(null);
    setSelectedClimb(null);
    setSelectedLap(null);
  }

  function handleClearHighlight() {
    setSelectedIntervalIndex(null);
    setSelectedClimb(null);
    setSelectedLap(null);
  }

  function cancelScheduledEditSave() {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }

  /**
   * After a stat edit, send the updated summary to the coach so their
   * calendar and athlete view show the same numbers. The server skips it when
   * the athlete has no coach or keeps this activity private.
   */
  async function shareEditedStatsWithCoach() {
    if (readOnly) return;
    if (visibilityQuery.data?.visibility === "self") return;
    try {
      const fresh = await detailQuery.refetch();
      const activity = fresh.data;
      if (!activity || activity.limited) return;
      const item = toShareItem(activity);
      if (!item) return;
      await apiJson("/api/coach/activities", {
        method: "POST",
        body: JSON.stringify({ activities: [item] }),
      });
    } catch {
      // Coach sharing is best-effort; the calendar share retries later.
    }
  }

  async function performEditSave(
    payload: ActivityEditPayload,
    serialized: string,
  ): Promise<boolean> {
    setSaveState("saving");
    try {
      await updateActivity.mutateAsync(payload);
      lastSavedRef.current = serialized;
      if (payload.stats !== undefined) void shareEditedStatsWithCoach();
      setEditError(null);
      setSaveState("saved");
      return true;
    } catch (caught) {
      setSaveState("error");
      setEditError(
        caught instanceof Error
          ? caught.message
          : "Could not save changes. Try again.",
      );
      return false;
    }
  }

  /** Save one payload now. A save that arrives during another is sent next. */
  function flushActivityEdit(
    payload: ActivityEditPayload,
    serialized: string,
  ): Promise<boolean> {
    if (serialized === lastSavedRef.current) return Promise.resolve(true);
    const active = inFlightSaveRef.current;
    if (active) {
      queuedSaveRef.current = { payload, serialized };
      return active.then(() => lastSavedRef.current === serialized);
    }
    const run = (async () => {
      let pending: { payload: ActivityEditPayload; serialized: string } | null =
        { payload, serialized };
      while (pending) {
        const ok = await performEditSave(pending.payload, pending.serialized);
        if (!ok) {
          queuedSaveRef.current = null;
          return false;
        }
        const queued = queuedSaveRef.current;
        queuedSaveRef.current = null;
        pending =
          queued && queued.serialized !== lastSavedRef.current ? queued : null;
      }
      return true;
    })();
    inFlightSaveRef.current = run;
    return run.finally(() => {
      if (inFlightSaveRef.current === run) inFlightSaveRef.current = null;
    });
  }

  function scheduleEditSave(next: ActivityEditDrafts, immediate = false) {
    cancelScheduledEditSave();
    const built = buildEditPayload(next);
    if (!built.ok) {
      setEditError(built.error);
      setSaveState("idle");
      return;
    }
    const serialized = JSON.stringify(built.payload);
    setEditError(null);
    if (serialized === lastSavedRef.current) {
      setSaveState("idle");
      return;
    }
    setSaveState("idle");
    saveTimerRef.current = window.setTimeout(
      () => {
        saveTimerRef.current = null;
        void flushActivityEdit(built.payload, serialized);
      },
      immediate ? 0 : ACTIVITY_AUTOSAVE_DELAY_MS,
    );
  }

  function updateEditDrafts(
    patch: Partial<ActivityEditDrafts>,
    immediate = false,
  ) {
    const current = draftsRef.current;
    if (!current) return;
    const next = { ...current, ...patch };
    draftsRef.current = next;
    setDrafts(next);
    scheduleEditSave(next, immediate);
  }

  function updateStatDraft(key: ActivityStatKey, value: string) {
    const current = draftsRef.current;
    if (!current) return;
    updateEditDrafts({
      stats: { ...current.stats, [key]: value },
      statsTouched: true,
    });
  }

  function flushPendingEdit(): Promise<boolean> {
    cancelScheduledEditSave();
    const current = draftsRef.current;
    if (!current) return Promise.resolve(true);
    const built = buildEditPayload(current);
    if (!built.ok) {
      setEditError(built.error);
      return Promise.resolve(false);
    }
    return flushActivityEdit(built.payload, JSON.stringify(built.payload));
  }

  function startEdit(target: "name" | "description" = "name") {
    if (!detail) return;
    editFocusRef.current = target;
    const next = draftsFromDetail(detail, unitSystem);
    const baseline = buildEditPayload(next);
    draftsRef.current = next;
    lastSavedRef.current = baseline.ok ? JSON.stringify(baseline.payload) : "";
    queuedSaveRef.current = null;
    cancelScheduledEditSave();
    setDrafts(next);
    setEditError(null);
    setSaveState("idle");
  }

  async function finishEdit() {
    cancelScheduledEditSave();
    for (;;) {
      const current = draftsRef.current;
      if (!current) return;
      const built = buildEditPayload(current);
      if (!built.ok) {
        setEditError(built.error);
        return;
      }
      const serialized = JSON.stringify(built.payload);
      if (serialized !== lastSavedRef.current) {
        const ok = await flushActivityEdit(built.payload, serialized);
        if (!ok) return;
        // Save anything typed while the request was in flight.
        const latest = draftsRef.current;
        if (!latest) return;
        const latestBuilt = buildEditPayload(latest);
        if (!latestBuilt.ok) {
          setEditError(latestBuilt.error);
          return;
        }
        if (JSON.stringify(latestBuilt.payload) !== lastSavedRef.current) {
          continue;
        }
      }
      break;
    }
    draftsRef.current = null;
    setDrafts(null);
    setEditError(null);
    setSaveState("idle");
  }

  function renderEffortStat(stat: DetailStat) {
    const graphable = resolveStatGraph(stat) !== null;
    const content = (
      <>
        <span className="text-xs font-medium text-muted">{stat.label}</span>
        <span className="inline-flex items-baseline gap-1">
          <span className="tnum text-sm font-semibold text-on-surface">
            {stat.value}
          </span>
          {stat.hint ? (
            <span className="hidden text-xs text-muted sm:inline">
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
        onClick={(event) => handleStatGraph(stat, event.currentTarget)}
        title={`Open ${stat.label} graph`}
        className="group inline-flex min-h-11 items-center gap-2 rounded-lg px-2 py-1 transition-colors duration-150 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-0"
      >
        {content}
        <span className="sr-only">Open {stat.label} graph</span>
      </button>
    ) : (
      <div className="inline-flex min-w-0 items-center gap-2 px-2 py-1">
        {content}
      </div>
    );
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
      case "torque":
        return channelSeriesFor(streams, "torque", group) !== null;
      case "coreTemp":
        return streams.coreTemp ? seriesHasValues(streams.coreTemp) : false;
      case "skinTemp":
        return streams.skinTemp ? seriesHasValues(streams.skinTemp) : false;
      case "heatStrain":
        return streams.heatStrain ? seriesHasValues(streams.heatStrain) : false;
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
  if (!detail.limited && detail.startDate) {
    tabs.push({ id: "route", label: hasRoute ? "Route" : "Weather" });
  }
  tabs.push({ id: "data", label: "Data" });
  if (visiblePanels.some((panel) => panel.tab === "custom")) {
    tabs.push({ id: "custom", label: "My panels" });
  }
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
        variant: notesOpen ? "tonal" : "outline",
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
    className: "size-10 sm:size-8 text-muted hover:text-on-surface",
  });

  return (
    <div className="space-y-6 sm:space-y-8">
      <header className="rounded-2xl surface-3d p-6 shadow-panel sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Link
            href="/activities"
            className="-ml-2 inline-flex h-9 items-center gap-2 rounded-full px-2 text-sm font-medium text-muted transition-colors hover:bg-surface-muted hover:text-on-surface"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Activities
          </Link>

          <div className="flex flex-wrap items-center gap-2">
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
              <ActivityGearMenu activity={detail} readOnly={readOnly} />
            ) : null}
            {notesButton}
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
            {!detail.limited ? (
              <button
                type="button"
                onClick={() => setCustomizeOpen(true)}
                aria-label="Customize activity summary and panels"
                className={buttonClassName({ variant: "outline", size: "sm" })}
              >
                <SlidersHorizontal aria-hidden="true" className="size-4" />
                <span className="hidden sm:inline">Customize</span>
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
          </div>
        </div>

        <span role="status" aria-live="polite" className="sr-only">
          {copyState === "copied"
            ? "Link copied to clipboard."
            : copyState === "error"
              ? "Could not copy link."
              : ""}
        </span>

        <div className="mt-6 flex items-start gap-4">
          <SportTile
            group={group}
            size="lg"
            muted={detail.limited}
            className="mt-1"
          />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-start gap-2">
              {drafts ? (
                <input
                  ref={nameInputRef}
                  type="text"
                  aria-label="Activity name"
                  value={drafts.name}
                  onChange={(event) =>
                    updateEditDrafts({ name: event.target.value })
                  }
                  onBlur={() => void flushPendingEdit()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      event.currentTarget.blur();
                    }
                  }}
                  maxLength={ACTIVITY_NAME_MAX_LENGTH}
                  autoComplete="off"
                  placeholder="Activity name"
                  className="display-title min-w-0 flex-1 rounded-none border-0 border-b border-outline-strong bg-transparent px-0 pb-1 text-2xl leading-tight text-on-surface outline-none transition-colors duration-150 placeholder:text-faint focus:border-primary sm:text-4xl"
                />
              ) : (
                <h1 className="display-title min-w-0 break-words text-balance text-2xl leading-tight text-on-surface sm:text-4xl">
                  {detail.name}
                </h1>
              )}
              {!detail.limited && !readOnly ? (
                <button
                  type="button"
                  onClick={
                    drafts
                      ? () => void finishEdit()
                      : () => startEdit("name")
                  }
                  aria-label={
                    drafts ? "Finish editing" : "Edit activity details"
                  }
                  aria-pressed={drafts !== null}
                  title={drafts ? "Done" : "Edit activity details"}
                  className={buttonClassName({
                    variant: drafts ? "tonal" : "ghost",
                    size: "icon",
                    className: drafts
                      ? "mt-0.5 size-10 shrink-0 sm:mt-1 sm:size-8"
                      : "mt-0.5 size-10 shrink-0 text-muted hover:text-on-surface sm:mt-1 sm:size-8",
                  })}
                >
                  {drafts ? (
                    <Check aria-hidden="true" className="size-4" />
                  ) : (
                    <Pencil aria-hidden="true" className="size-4" />
                  )}
                </button>
              ) : null}
            </div>
            <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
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
                  className="rounded-md border border-outline bg-surface-muted px-2 py-0.5 text-xs font-medium leading-none text-muted"
                >
                  {badge}
                </span>
              ))}
            </p>
            {drafts ? (
              <>
                <textarea
                  ref={descriptionInputRef}
                  aria-label="Activity description"
                  value={drafts.description}
                  onChange={(event) =>
                    updateEditDrafts({ description: event.target.value })
                  }
                  onBlur={() => void flushPendingEdit()}
                  maxLength={ACTIVITY_DESCRIPTION_MAX_LENGTH}
                  rows={2}
                  placeholder="Add a short description for this activity."
                  className="mt-4 min-h-14 w-full resize-y rounded-none border-0 border-b border-outline-strong bg-transparent px-0 pb-2 text-sm leading-relaxed text-on-surface outline-none transition-colors duration-150 placeholder:text-faint focus:border-primary"
                />
                {saveState !== "idle" ? (
                  <p
                    role="status"
                    aria-live="polite"
                    className="mt-2 flex items-center gap-2 text-xs text-muted"
                  >
                    {saveState === "saving" ? (
                      <>
                        <LoaderCircle
                          aria-hidden="true"
                          className="size-3 animate-spin motion-reduce:animate-none"
                        />
                        Saving...
                      </>
                    ) : saveState === "saved" ? (
                      <>
                        <Check
                          aria-hidden="true"
                          className="size-3 text-secondary"
                          strokeWidth={2}
                        />
                        Saved
                      </>
                    ) : (
                      "Not saved."
                    )}
                  </p>
                ) : null}
                {editError ? (
                  <div className="mt-2">
                    <InlineAlert tone="error">{editError}</InlineAlert>
                  </div>
                ) : null}
              </>
            ) : detail.description ? (
              <p className="mt-4 max-w-3xl whitespace-pre-line text-sm leading-relaxed text-on-surface">
                {detail.description}
              </p>
            ) : !detail.limited && !readOnly ? (
              <button
                type="button"
                onClick={() => startEdit("description")}
                className="-ml-2 mt-2 inline-flex h-8 items-center gap-2 rounded-full px-2 text-sm font-medium text-muted transition-colors hover:bg-surface-muted hover:text-on-surface"
              >
                <Plus aria-hidden="true" className="size-4" />
                Add description
              </button>
            ) : null}
          </div>
        </div>

        {!detail.limited ? (
          <>
            <div
              className={cn(
                "mt-8 flex flex-wrap gap-x-6 gap-y-4 sm:gap-x-10",
                layout.summaryStyle === "row" ? "items-end" : "items-center",
              )}
            >
              <nav
                aria-label="Activity navigation"
                className="-ml-2 flex w-full items-center gap-0.5 self-center sm:w-auto"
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
              {displayedHeaderStats.length > 0 ? (
                <div className={summaryStatsClass(layout.summaryStyle)}>
                  {displayedHeaderStats.map((stat) => {
                    const graphable = resolveStatGraph(stat) !== null;
                    const content = (
                      <>
                        <span className="block text-left text-xs font-medium text-muted">
                          {stat.label}
                        </span>
                        <span
                          className={cn(
                            "display-number mt-2 block whitespace-nowrap text-left leading-none text-on-surface",
                            summaryStatValueClass(layout.summaryStyle),
                          )}
                        >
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
                        className="group -mx-2 min-h-11 min-w-0 rounded-xl px-2 py-1 text-left transition-colors duration-150 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-0"
                      >
                        {content}
                        <span className="sr-only">Open {stat.label} graph</span>
                      </button>
                    ) : (
                      <div
                        key={stat.label}
                        className="-mx-2 min-w-0 px-2 py-1"
                      >
                        {content}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="py-1 text-sm text-muted">
                  Summary fields are hidden. Use Customize to show them.
                </p>
              )}
            </div>

            {drafts || effortStats.length > 0 ? (
              <div className="mt-6 border-t border-outline pt-4">
                <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
                  <span className="inline-flex items-center gap-2 self-center text-xs font-medium text-muted">
                    <Flame aria-hidden="true" className="size-4 shrink-0" />
                    Effort &amp; fuel
                  </span>
                  {drafts ? (
                    <>
                      <label className="inline-flex min-w-0 items-center gap-2 px-2 py-1">
                        <span className="text-xs font-medium text-muted">
                          RPE
                        </span>
                        <select
                          value={drafts.rpe}
                          onChange={(event) =>
                            updateEditDrafts({ rpe: event.target.value }, true)
                          }
                          onBlur={() => void flushPendingEdit()}
                          className={cn(INLINE_EDIT_CONTROL_CLASS, "tnum")}
                        >
                          <option value="">Not set</option>
                          {RPE_OPTIONS.map((value) => (
                            <option key={value} value={value}>
                              {value}/10
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="inline-flex min-w-0 items-center gap-2 px-2 py-1">
                        <span className="text-xs font-medium text-muted">
                          Feel
                        </span>
                        <select
                          value={drafts.feel}
                          onChange={(event) =>
                            updateEditDrafts({ feel: event.target.value }, true)
                          }
                          onBlur={() => void flushPendingEdit()}
                          className={INLINE_EDIT_CONTROL_CLASS}
                        >
                          <option value="">Not set</option>
                          {FEEL_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.value} · {option.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="inline-flex min-w-0 items-center gap-2 px-2 py-1">
                        <span className="text-xs font-medium text-muted">
                          CHO
                        </span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min="0"
                          max={ACTIVITY_EFFORT_MAX_GRAMS}
                          step="1"
                          value={drafts.carbsUsed}
                          onChange={(event) =>
                            updateEditDrafts({ carbsUsed: event.target.value })
                          }
                          onBlur={() => void flushPendingEdit()}
                          placeholder="—"
                          aria-label="CHO used in grams"
                          className={cn(
                            INLINE_EDIT_CONTROL_CLASS,
                            "tnum w-16 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
                          )}
                        />
                        <span className="text-xs text-muted">g</span>
                      </label>
                      <label className="inline-flex min-w-0 items-center gap-2 px-2 py-1">
                        <span className="text-xs font-medium text-muted">
                          CHO in
                        </span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min="0"
                          max={ACTIVITY_EFFORT_MAX_GRAMS}
                          step="1"
                          value={drafts.carbsIngested}
                          onChange={(event) =>
                            updateEditDrafts({
                              carbsIngested: event.target.value,
                            })
                          }
                          onBlur={() => void flushPendingEdit()}
                          placeholder="—"
                          aria-label="CHO in grams eaten"
                          className={cn(
                            INLINE_EDIT_CONTROL_CLASS,
                            "tnum w-16 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
                          )}
                        />
                        <span className="text-xs text-muted">g</span>
                      </label>
                      {effortStats
                        .filter(
                          (stat) => !EDITABLE_EFFORT_LABELS.has(stat.label),
                        )
                        .map(renderEffortStat)}
                    </>
                  ) : (
                    effortStats.map(renderEffortStat)
                  )}
                </div>
              </div>
            ) : null}

            {drafts && !detail.limited ? (
              <fieldset className="mt-4">
                <legend className="text-xs font-medium text-muted">
                  Stats
                  <span className="ml-2 font-normal text-faint">
                    Clear a field to use the recorded value.
                  </span>
                </legend>
                <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
                  {STAT_EDIT_FIELDS.map((field) => {
                    const unit =
                      field.kind === "distance"
                        ? distanceUnitLabel(unitSystem)
                        : field.kind === "elevation"
                          ? unitSystem === "imperial"
                            ? "ft"
                            : "m"
                          : field.kind === "duration"
                            ? "h:mm:ss"
                            : field.unit;
                    const edited = detail.statEdits?.[field.key] !== undefined;
                    return (
                      <label key={field.key} className="flex min-w-0 flex-col gap-1">
                        <span className="flex items-center gap-1 text-xs text-muted">
                          {field.label}
                          {edited ? (
                            <span className="text-[0.65rem] text-primary">
                              edited
                            </span>
                          ) : null}
                        </span>
                        <span className="flex items-baseline gap-1">
                          <input
                            type="text"
                            inputMode={
                              field.kind === "duration" ? "text" : "decimal"
                            }
                            value={drafts.stats[field.key]}
                            onChange={(event) =>
                              updateStatDraft(field.key, event.target.value)
                            }
                            onBlur={() => void flushPendingEdit()}
                            placeholder="—"
                            aria-label={`${field.label}${unit ? ` (${unit})` : ""}`}
                            className={cn(
                              INLINE_EDIT_CONTROL_CLASS,
                              "tnum w-full min-w-0",
                            )}
                          />
                          {unit ? (
                            <span className="shrink-0 text-xs text-muted">
                              {unit}
                            </span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ) : null}

            {plannedComparison ? (
              <section
                aria-label="Planned vs actual"
                className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-outline bg-surface-muted/40 px-3 py-2"
              >
                <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted">
                  <Target aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="truncate font-medium text-on-surface">
                    {plannedComparison.eventName}
                  </span>
                </span>
                {plannedComparison.rows.length > 0 ? (
                  <dl className="flex flex-wrap gap-x-4 gap-y-1">
                    {plannedComparison.rows.map((row) => (
                      <div
                        key={row.label}
                        className="tnum flex items-baseline gap-1 text-xs"
                      >
                        <dt className="text-muted">{row.label}</dt>
                        <dd className="text-on-surface">
                          <span className="font-semibold">{row.actual}</span>
                          <span className="text-muted"> / {row.planned}</span>
                          {row.percent !== null ? (
                            <span className="ml-1 text-muted">
                              {row.percent}%
                            </span>
                          ) : null}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <span className="text-xs text-muted">No targets.</span>
                )}
                {plannedComparison.source === "manual" ? (
                  <button
                    type="button"
                    onClick={handleUnlinkEvent}
                    aria-label={`Unlink this activity from ${plannedComparison.eventName}`}
                    title="Unlink"
                    className="ml-auto grid size-7 place-items-center rounded-md text-muted transition-colors hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <Unlink aria-hidden="true" className="size-3.5" />
                  </button>
                ) : null}
              </section>
            ) : null}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-b border-outline pb-4">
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
                className="-ml-2 inline-flex h-8 items-center gap-2 rounded-full px-2 text-sm font-medium text-on-surface transition-colors hover:bg-surface-muted"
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
                <span className="inline-flex min-w-0 items-center gap-2 text-xs text-muted">
                  <Watch aria-hidden="true" className="size-4 shrink-0" />
                  <span className="truncate">{detail.deviceName}</span>
                </span>
              ) : null}
            </div>

            <div
              className={cn(
                "pt-6",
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
                  fieldsOpen === null ? "mt-4 md:mt-6" : fieldsOpen ? "mt-6" : "mt-4"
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

      {notesOpen ? (
        <ActivityNotesPanel
          id="activity-notes-panel"
          activityId={activityId}
          activityName={detail.name}
          activityDate={detail.startDateLocal ?? detail.startDate ?? ""}
          readOnly={readOnly}
          onClose={() => setNotesOpen(false)}
        />
      ) : null}

      <div className="grid gap-6">

        <div className="min-w-0 space-y-6">
          {detail.limited ? (
            <section
              aria-labelledby="limited-heading"
              className="rounded-xl border border-dashed border-outline-strong bg-surface p-6 shadow-panel sm:p-8"
            >
              <div className="min-w-0">
                <h2
                  id="limited-heading"
                  className="display-title text-balance text-2xl leading-tight text-on-surface"
                >
                  Strava keeps this activity private
                </h2>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                  intervals.icu shares only a limited entry for Strava activities.
                </p>
                <div className="mt-6 flex flex-wrap gap-4">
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
              <div className="flex items-end justify-between gap-4 border-b border-outline">
                <ActivitySectionTabs
                  tabs={tabs}
                  currentTab={currentTab}
                  onSelect={(id) => {
                    setChartFocus(null);
                    setActiveTab(id);
                  }}
                />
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
                        className="rounded-2xl surface-3d p-6 shadow-panel sm:p-8"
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
                        className="rounded-2xl surface-3d p-6 shadow-panel sm:p-8"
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
                        className="rounded-2xl surface-3d p-6 shadow-panel sm:p-8"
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
                          chartLayout={sportChartLayout}
                        />
                      </section>
                    ) : enabled ? (
                      <section
                        aria-label="No stream data"
                        className="rounded-xl border border-dashed border-outline-strong bg-surface p-6"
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
                        className="rounded-2xl surface-3d p-6 shadow-panel sm:p-8"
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
                        className="scroll-mt-24 rounded-2xl surface-3d p-6 shadow-panel sm:p-8"
                      >
                        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
                          <div className="min-w-0">
                            <h2
                              id="intervals-heading"
                              className="display-title scroll-mt-24 text-2xl leading-tight text-on-surface"
                            >
                              Intervals
                            </h2>
                            <p className="mt-1 text-xs text-muted">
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
                          <p className="rounded-xl border border-dashed border-outline-strong bg-surface p-4 text-sm text-muted">
                            No watch intervals were recorded for this activity.
                            Switch to Auto intervals to group the stream.
                          </p>
                        )}
                      </section>
                    ) : null}
                    <ActivityCustomPanels
                      tab="timeline"
                      panels={visiblePanels}
                      detail={detail}
                      streams={streams}
                      unitSystem={unitSystem}
                    />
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
                    {enabled && streams ? (
                      <ActivityPowerAnalysis
                        streams={streams}
                        activityDate={dayKey}
                        ftpWatts={detail.ftpWatts}
                      />
                    ) : null}
                    {enabled && streams && missingCoreChannels(streams).length === 3 ? (
                      <p className="rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-3 text-sm leading-relaxed text-muted">
                        CORE sensor metrics (core temperature, skin
                        temperature, heat strain) are not recorded in this
                        activity.
                      </p>
                    ) : null}
                    {enabled && streams ? (
                      <ActivityLapsPanel
                        activityId={activityId}
                        streams={streams}
                        group={group}
                        unitSystem={unitSystem}
                        autoIntervals={autoIntervals}
                        climbs={climbs}
                        selectedLapId={selectedLap?.id ?? null}
                        onSelectLap={(lap) => {
                          if (lap) {
                            setSelectedIntervalIndex(null);
                            setSelectedClimb(null);
                          }
                          setSelectedLap(lap);
                        }}
                      />
                    ) : null}
                    {enabled && streams ? (
                      <ActivityClassicCharts
                        streams={streams}
                        group={group}
                        unitSystem={unitSystem}
                        weightKg={detail.weightKg}
                      />
                    ) : null}
                    {enabled && streams ? (
                      <ActivityClimbs
                        streams={streams}
                        unitSystem={unitSystem}
                        selectedIndex={selectedClimb?.index ?? null}
                        onSelectClimb={handleSelectClimb}
                        onClearHighlight={handleClearHighlight}
                      />
                    ) : null}
                    {enabled ? (
                      <ActivityZonesPace
                        zoneSets={detail.zoneSets}
                        streams={streams}
                        unitSystem={unitSystem}
                        group={group}
                      />
                    ) : null}
                    {enabled && streams ? (
                      <LabGate feature="Stream zones">
                        <ActivityStreamZones
                          streams={streams}
                          type={detail.type}
                          unitSystem={unitSystem}
                        />
                      </LabGate>
                    ) : null}
                    <ActivityCustomPanels
                      tab="analysis"
                      panels={visiblePanels}
                      detail={detail}
                      streams={streams}
                      unitSystem={unitSystem}
                    />
                  </>
                ) : null}

                {currentTab === "splits" && splits.length > 0 ? (
                  <>
                    <section
                      aria-label="Splits"
                      className="rounded-2xl surface-3d p-6 shadow-panel sm:p-8"
                    >
                      <ActivitySplits splits={splits} unitSystem={unitSystem} />
                    </section>
                    <ActivityCustomPanels
                      tab="splits"
                      panels={visiblePanels}
                      detail={detail}
                      streams={streams}
                      unitSystem={unitSystem}
                    />
                  </>
                ) : null}

                {currentTab === "route" ? (
                  <>
                    {enabled && streams && hasRoute ? (
                      <section
                        aria-label="Route map"
                        className="rounded-2xl surface-3d p-6 shadow-panel sm:p-8"
                      >
                        <ActivityMap
                          streams={streams}
                          cursorIndex={cursorIndex}
                          highlightRange={highlightRange}
                          highlightLabel={highlightLabel}
                          unitSystem={unitSystem}
                        />
                      </section>
                    ) : null}
                    {detail.startDate ? (
                      <>
                        <ActivityWeatherCard
                          activityId={activityId}
                          latitude={weatherPoint?.latitude ?? null}
                          longitude={weatherPoint?.longitude ?? null}
                          at={detail.startDate}
                          unitSystem={unitSystem}
                        />
                        <ActivityWeatherAnalysis
                          activityId={activityId}
                          latitude={weatherPoint?.latitude ?? null}
                          longitude={weatherPoint?.longitude ?? null}
                          at={detail.startDate}
                          type={detail.type}
                          durationSeconds={detail.movingTimeSeconds}
                          streams={streams}
                          unitSystem={unitSystem}
                        />
                      </>
                    ) : null}
                    <ActivityCustomPanels
                      tab="route"
                      panels={visiblePanels}
                      detail={detail}
                      streams={streams}
                      unitSystem={unitSystem}
                    />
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
                    <LabGate feature="Stream CSV editing">
                      <ActivityStreamCsvPanel
                        activityId={activityId}
                        streams={originalStreams}
                        readOnly={readOnly}
                      />
                    </LabGate>
                    <ActivityGearCard activity={detail} readOnly={readOnly} />
                    <ActivityCustomPanels
                      tab="data"
                      panels={visiblePanels}
                      detail={detail}
                      streams={streams}
                      unitSystem={unitSystem}
                    />
                  </>
                ) : null}

                {currentTab === "custom" ? (
                  <ActivityCustomPanels
                    tab="custom"
                    panels={visiblePanels}
                    detail={detail}
                    streams={streams}
                    unitSystem={unitSystem}
                  />
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>

      <ActivityLayoutSettings
        open={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        headerLabels={headerLabels}
        group={group}
      />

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
