"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type RefObject,
} from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type DotItemDotProps,
} from "recharts";
import { RefreshCw, X } from "lucide-react";
import { ChartTooltipCard, type ChartTooltipItem } from "@/components/fitness/chart-tooltip";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import {
  buildActivityTrendPoints,
  describeTrend,
  formatTrendAxisTick,
  formatTrendValue,
  getActivityTrendDescriptor,
  TREND_RANGE_OPTIONS,
  type ActivityTrendMetric,
  type ActivityTrendPoint,
  type TrendWindowDays,
} from "@/lib/activity-trends";
import { getActivityDateKey } from "@/lib/calendar";
import {
  formatDayLong,
  formatDayMonth,
  formatDayShort,
} from "@/lib/calendar-format";
import { utcMsToDateKey, type DateKey } from "@/lib/date-keys";
import type { ActivitySummary } from "@/lib/intervals/types";
import type { SportGroupId } from "@/lib/sports";
import type { UnitSystem } from "@/lib/units";

type TrendRow = {
  activityId: string;
  activityName: string;
  dateKey: DateKey;
  timeMs: number;
  primary: number | null;
  secondary: number | null;
  isCurrent: boolean;
};

function buildTrendRows(
  primaryPoints: readonly ActivityTrendPoint[],
  secondaryPoints: readonly ActivityTrendPoint[],
): TrendRow[] {
  const rows = new Map<string, TrendRow>();
  const ensureRow = (point: ActivityTrendPoint): TrendRow => {
    const existing = rows.get(point.activityId);
    if (existing) return existing;
    const row: TrendRow = {
      activityId: point.activityId,
      activityName: point.activityName,
      dateKey: point.dateKey,
      timeMs: point.timeMs,
      primary: null,
      secondary: null,
      isCurrent: point.isCurrent,
    };
    rows.set(point.activityId, row);
    return row;
  };
  for (const point of primaryPoints) ensureRow(point).primary = point.value;
  for (const point of secondaryPoints) ensureRow(point).secondary = point.value;
  // Two sessions on the same day can share an activity date; the timestamp
  // keeps them apart.
  return [...rows.values()].sort(
    (a, b) => a.timeMs - b.timeMs || a.activityId.localeCompare(b.activityId),
  );
}

const TREND_RANGE_SEGMENTS: readonly { value: string; label: string }[] =
  TREND_RANGE_OPTIONS.map((days) => ({ value: String(days), label: `${days}d` }));

function isTrendRow(value: unknown): value is TrendRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<TrendRow>;
  return (
    typeof row.activityId === "string" &&
    typeof row.activityName === "string" &&
    typeof row.dateKey === "string" &&
    typeof row.timeMs === "number" &&
    typeof row.isCurrent === "boolean"
  );
}

type TrendDotProps = Omit<DotItemDotProps, "payload"> & {
  payload?: unknown;
  colorVar: string;
  radius: number;
  onOpen: (row: TrendRow) => void;
};

/** A trend point with a larger hit area; a click opens that activity. */
function TrendDot({
  cx,
  cy,
  payload,
  colorVar,
  radius,
  onOpen,
}: TrendDotProps) {
  if (typeof cx !== "number" || typeof cy !== "number" || !isTrendRow(payload)) {
    return null;
  }
  const row = payload;
  return (
    <g>
      {!row.isCurrent ? (
        <circle
          cx={cx}
          cy={cy}
          r={12}
          fill="transparent"
          pointerEvents="all"
          className="cursor-pointer"
          onClick={() => onOpen(row)}
        />
      ) : null}
      <circle
        cx={cx}
        cy={cy}
        r={radius}
        fill={`var(${colorVar})`}
        pointerEvents="none"
      />
    </g>
  );
}

type TrendTooltipProps = {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: TrendRow }>;
  statLabel: string;
  primaryMetric: ActivityTrendMetric;
  secondaryMetric: ActivityTrendMetric | null;
  secondaryLabel: string | null;
  unitSystem: UnitSystem;
  group: SportGroupId;
};

function TrendTooltip({
  active,
  payload,
  statLabel,
  primaryMetric,
  secondaryMetric,
  secondaryLabel,
  unitSystem,
  group,
}: TrendTooltipProps) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  const items: ChartTooltipItem[] = [];
  if (row.primary !== null) {
    items.push({
      key: "primary",
      label: statLabel,
      value: formatTrendValue(primaryMetric, row.primary, unitSystem, group),
      color: `var(${getActivityTrendDescriptor(primaryMetric).colorVar})`,
    });
  }
  if (row.secondary !== null && secondaryMetric) {
    items.push({
      key: "secondary",
      label: secondaryLabel ?? getActivityTrendDescriptor(secondaryMetric).label,
      value: formatTrendValue(secondaryMetric, row.secondary, unitSystem, group),
      color: `var(${getActivityTrendDescriptor(secondaryMetric).colorVar})`,
    });
  }
  if (items.length === 0) return null;
  return (
    <ChartTooltipCard
      title={formatDayShort(row.dateKey, true)}
      subtitle={row.activityName}
      items={items}
      footer={row.isCurrent ? "This activity" : "Click or tap to open"}
    />
  );
}

/**
 * A history graph for one activity stat. Opens when a stat without an
 * in-activity stream panel is clicked, or as a fallback when the activity has
 * no matching stream. The range is 7, 30, 90, or 365 days; a click on a point
 * opens that activity.
 */
export function ActivityStatGraphDialog({
  statLabel,
  primaryMetric,
  secondaryMetric = null,
  secondaryLabel = null,
  current,
  history,
  loading,
  error,
  onRetry,
  rangeDays,
  onRangeChange,
  returnFocusRef,
  unitSystem,
  group,
  onClose,
}: {
  statLabel: string;
  primaryMetric: ActivityTrendMetric;
  secondaryMetric?: ActivityTrendMetric | null;
  secondaryLabel?: string | null;
  current: ActivitySummary;
  history: readonly ActivitySummary[];
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  rangeDays: TrendWindowDays;
  onRangeChange: (days: TrendWindowDays) => void;
  /** Stat button to focus again when the dialog closes. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  unitSystem: UnitSystem;
  group: SportGroupId;
  onClose: () => void;
}) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const rangeLabelId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const returnTarget =
      returnFocusRef?.current ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    if (!dialog.open) dialog.showModal();
    closeButtonRef.current?.focus();
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      if (dialog.open) dialog.close();
      document.documentElement.style.overflow = previousOverflow;
      if (returnTarget && returnTarget.isConnected) returnTarget.focus();
    };
  }, [returnFocusRef]);

  // Keep Tab and Shift+Tab inside the modal dialog. Native <dialog> already
  // makes the page inert; wrapping at the edges makes the cycle predictable.
  function handleDialogKeyDown(
    event: ReactKeyboardEvent<HTMLDialogElement>,
  ) {
    if (event.key !== "Tab") return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((element) => {
      if (
        element instanceof HTMLInputElement &&
        element.type === "radio" &&
        !element.checked
      ) {
        return false;
      }
      return element.getClientRects().length > 0;
    });
    if (focusables.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !dialog.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !dialog.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  const primaryPoints = useMemo(
    () =>
      buildActivityTrendPoints(
        primaryMetric,
        history,
        current,
        unitSystem,
        group,
        rangeDays,
      ),
    [current, group, history, primaryMetric, rangeDays, unitSystem],
  );
  const secondaryPoints = useMemo(
    () =>
      secondaryMetric
        ? buildActivityTrendPoints(
            secondaryMetric,
            history,
            current,
            unitSystem,
            group,
            rangeDays,
          )
        : [],
    [current, group, history, rangeDays, secondaryMetric, unitSystem],
  );
  const rows = useMemo(
    () => buildTrendRows(primaryPoints, secondaryPoints),
    [primaryPoints, secondaryPoints],
  );

  const primaryDescriptor = getActivityTrendDescriptor(primaryMetric);
  const secondaryDescriptor = secondaryMetric
    ? getActivityTrendDescriptor(secondaryMetric)
    : null;
  const hasSecondary = secondaryPoints.length > 0 && secondaryDescriptor !== null;
  const currentPoint =
    primaryPoints.find((point) => point.isCurrent) ??
    primaryPoints[primaryPoints.length - 1] ??
    null;
  const currentTime = currentPoint?.timeMs ?? null;
  const activityDay = getActivityDateKey(current);
  const rowsWithSecondary = rows.filter((row) => row.secondary !== null);
  const hasData = primaryPoints.length > 0 || rowsWithSecondary.length > 0;

  const minTime = rows[0]?.timeMs ?? 0;
  const maxTime = rows[rows.length - 1]?.timeMs ?? minTime;
  const span = maxTime - minTime;
  const pad = span > 0 ? Math.max(span * 0.04, 6 * 3_600_000) : 12 * 3_600_000;
  const xDomain: [number, number] = [minTime - pad, maxTime + pad];

  const description = describeTrend(statLabel, primaryPoints);
  const reverseRows = useMemo(() => [...rows].reverse(), [rows]);

  function openTrendActivity(row: TrendRow) {
    if (row.isCurrent) return;
    onClose();
    router.push(`/activities/${encodeURIComponent(row.activityId)}`);
  }

  return (
    <dialog
      ref={dialogRef}
      className="sheet-dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onKeyDown={handleDialogKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event: MouseEvent<HTMLDialogElement>) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="pointer-events-none flex h-full w-full items-end justify-center sm:items-center sm:p-6">
        <div className="sheet-panel pointer-events-auto flex max-h-[92dvh] w-full max-w-[40rem] flex-col overflow-hidden rounded-t-2xl border border-outline bg-surface text-on-surface shadow-panel sm:max-h-[88dvh] sm:rounded-2xl">
          <div className="flex items-start justify-between gap-4 border-b border-outline px-5 pb-4 pt-5 sm:px-6">
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted">
                Last {rangeDays} days
              </p>
              <h2
                id={titleId}
                className="display-title mt-0.5 text-[1.35rem] text-on-surface"
              >
                {statLabel} trend
              </h2>
              <p id={descriptionId} className="mt-1 text-xs leading-relaxed text-muted">
                {currentPoint
                  ? `This activity: ${currentPoint.formatted}. Each point is one activity.`
                  : "Each point is one activity."}
              </p>
            </div>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              aria-label="Close stat graph"
              className="grid size-11 shrink-0 place-items-center rounded-xl border border-outline-strong bg-surface text-muted transition-colors hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:size-10"
            >
              <X aria-hidden="true" className="size-5" />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <span id={rangeLabelId} className="text-xs font-medium text-muted">
                Range
              </span>
              <SegmentedControl
                name="activity-trend-range"
                value={String(rangeDays)}
                options={TREND_RANGE_SEGMENTS}
                onChange={(value) => {
                  const next = TREND_RANGE_OPTIONS.find(
                    (days) => String(days) === value,
                  );
                  if (next) onRangeChange(next);
                }}
                labelledBy={rangeLabelId}
              />
            </div>
            {loading ? (
              <div aria-busy="true" aria-label="Loading stat history">
                <Skeleton className="h-64 w-full sm:h-72" rounded="xl" />
              </div>
            ) : error && history.length === 0 ? (
              <div
                role="alert"
                className="flex flex-col items-center gap-3 rounded-2xl border border-error/35 bg-error-container/50 px-4 py-9 text-center text-sm text-on-error-container"
              >
                <p>Could not load earlier activities. {error.message}</p>
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-current/30 px-3 text-xs font-semibold transition-colors hover:bg-error-container/60 sm:h-9"
                >
                  <RefreshCw aria-hidden="true" className="size-3.5" />
                  Try again
                </button>
              </div>
            ) : !hasData ? (
              <p className="rounded-2xl border border-dashed border-outline-strong bg-surface-muted/40 px-4 py-9 text-center text-sm text-muted">
                No {primaryDescriptor.label.toLowerCase()} values in the last{" "}
                {rangeDays} days yet.
              </p>
            ) : (
              <>
                <div
                  role="img"
                  aria-label={description}
                  className="summary-chart h-[260px] w-full sm:h-[300px]"
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={rows}
                      margin={{ top: 10, right: 10, bottom: 0, left: -8 }}
                      accessibilityLayer
                    >
                      <CartesianGrid
                        vertical={false}
                        stroke="var(--chart-grid)"
                        strokeDasharray="3 6"
                      />
                      <XAxis
                        type="number"
                        dataKey="timeMs"
                        scale="time"
                        domain={xDomain}
                        tickLine={false}
                        axisLine={false}
                        tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                        tickMargin={8}
                        minTickGap={28}
                        tickFormatter={(value: number) =>
                          formatDayMonth(utcMsToDateKey(value))
                        }
                      />
                      <YAxis
                        width={46}
                        tickLine={false}
                        axisLine={false}
                        tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                        domain={
                          primaryMetric === "feel" ? [1, 5] : ["auto", "auto"]
                        }
                        ticks={
                          primaryMetric === "feel" ? [1, 2, 3, 4, 5] : undefined
                        }
                        tickFormatter={(value: number) =>
                          formatTrendAxisTick(
                            primaryMetric,
                            value,
                            unitSystem,
                            group,
                          )
                        }
                      />
                      <Tooltip
                        cursor={{
                          stroke: "var(--chart-cursor)",
                          strokeDasharray: "3 3",
                          strokeWidth: 1,
                        }}
                        content={
                          <TrendTooltip
                            statLabel={statLabel}
                            primaryMetric={primaryMetric}
                            secondaryMetric={secondaryMetric}
                            secondaryLabel={secondaryLabel}
                            unitSystem={unitSystem}
                            group={group}
                          />
                        }
                        wrapperStyle={{ outline: "none" }}
                        isAnimationActive={false}
                      />
                      {currentTime !== null && rows.length > 1 ? (
                        <ReferenceLine
                          x={currentTime}
                          stroke="var(--chart-cursor)"
                          strokeDasharray="3 4"
                          strokeOpacity={0.45}
                        />
                      ) : null}
                      <Line
                        type="monotone"
                        dataKey="primary"
                        name={statLabel}
                        stroke={`var(${primaryDescriptor.colorVar})`}
                        strokeWidth={2.25}
                        dot={(props) => (
                          <TrendDot
                            {...props}
                            colorVar={primaryDescriptor.colorVar}
                            radius={2.6}
                            onOpen={openTrendActivity}
                          />
                        )}
                        activeDot={{ r: 4.5, strokeWidth: 0 }}
                        connectNulls
                        isAnimationActive={false}
                      />
                      {hasSecondary && secondaryDescriptor ? (
                        <Line
                          type="monotone"
                          dataKey="secondary"
                          name={secondaryLabel ?? secondaryDescriptor.label}
                          stroke={`var(${secondaryDescriptor.colorVar})`}
                          strokeWidth={2}
                          strokeDasharray="4 3"
                          dot={(props) => (
                            <TrendDot
                              {...props}
                              colorVar={secondaryDescriptor.colorVar}
                              radius={2.4}
                              onOpen={openTrendActivity}
                            />
                          )}
                          activeDot={{ r: 4, strokeWidth: 0 }}
                          connectNulls
                          isAnimationActive={false}
                        />
                      ) : null}
                    </LineChart>
                  </ResponsiveContainer>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="size-2 rounded-full"
                      style={{
                        backgroundColor: `var(${primaryDescriptor.colorVar})`,
                      }}
                    />
                    {statLabel}
                  </span>
                  {hasSecondary && secondaryDescriptor ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className="size-2 rounded-full"
                        style={{
                          backgroundColor: `var(${secondaryDescriptor.colorVar})`,
                        }}
                      />
                      {secondaryLabel ?? secondaryDescriptor.label}
                    </span>
                  ) : null}
                  {rows.length > 1 && currentTime !== null ? (
                    <span>Dashed line marks this activity.</span>
                  ) : null}
                  {rows.length === 1 ? (
                    <span>Only one activity has this value in the range.</span>
                  ) : null}
                </div>

                {rows.length > 0 ? (
                  <details className="mt-4 rounded-xl border border-outline bg-surface-muted/40">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-medium text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                      <span>Activities in this range</span>
                      <span className="tnum text-muted">{rows.length}</span>
                    </summary>
                    <ul className="max-h-64 space-y-0.5 overflow-y-auto border-t border-outline p-1">
                      {reverseRows.map((row) => {
                        const primaryValue =
                          row.primary !== null
                            ? formatTrendValue(
                                primaryMetric,
                                row.primary,
                                unitSystem,
                                group,
                              )
                            : null;
                        const secondaryValue =
                          row.secondary !== null && secondaryMetric
                            ? formatTrendValue(
                                secondaryMetric,
                                row.secondary,
                                unitSystem,
                                group,
                              )
                            : null;
                        const values = [primaryValue, secondaryValue]
                          .filter(Boolean)
                          .join(" · ");
                        const rowText = (
                          <>
                            <span className="min-w-0">
                              <span className="block truncate text-xs font-medium text-on-surface">
                                {row.activityName}
                              </span>
                              <span className="block text-[0.68rem] text-muted">
                                {formatDayShort(row.dateKey, true)}
                                {row.isCurrent ? " · This activity" : ""}
                              </span>
                            </span>
                            <span className="tnum shrink-0 text-right text-xs text-on-surface">
                              {values}
                            </span>
                          </>
                        );
                        return (
                          <li key={row.activityId}>
                            {row.isCurrent ? (
                              <div className="flex min-h-11 items-center justify-between gap-3 rounded-lg px-2.5 py-1.5">
                                {rowText}
                              </div>
                            ) : (
                              <Link
                                href={`/activities/${encodeURIComponent(row.activityId)}`}
                                onClick={onClose}
                                className="flex min-h-11 items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                              >
                                {rowText}
                              </Link>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                ) : null}
              </>
            )}
          </div>

          {activityDay ? (
            <div className="border-t border-outline px-5 py-3 text-[0.68rem] leading-relaxed text-muted sm:px-6">
              {primaryDescriptor.label} from the last {rangeDays} days ending{" "}
              {formatDayLong(activityDay)}. Click or tap a point to open that
              activity.
            </div>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}
