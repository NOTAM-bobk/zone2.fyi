"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Check, Flag, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { inputClassName } from "@/components/ui/secret-input";
import { useActivityLaps } from "@/hooks/use-activity-laps";
import { overlayColorVar } from "@/lib/activity-files/overlay";
import type { Climb } from "@/lib/climb-score";
import {
  DEFAULT_LAP_COLUMNS,
  LAP_COLUMN_OPTIONS,
  LAP_OVERLAY_METRICS,
  buildDetectedSegments,
  buildLapOverlay,
  compareLaps,
  formatLapDistance,
  formatLapDrift,
  formatLapPace,
  formatLapRange,
  lapRangeFromTimes,
  type LapColumnId,
  type LapOverlayMetric,
  type LapRow,
  type ResolvedLap,
} from "@/lib/custom-laps";
import type { ActivityInterval, ActivityStreams } from "@/lib/intervals/types";
import type { SportGroupId } from "@/lib/sports";
import {
  formatDuration,
  formatElevation,
  type UnitSystem,
} from "@/lib/units";
import { cn } from "@/lib/utils";

const FIELD_BUTTON =
  "grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-35";

function formatSignedDuration(seconds: number): string {
  const sign = seconds > 0 ? "+" : seconds < 0 ? "−" : "";
  return `${sign}${formatDuration(Math.abs(seconds))}`;
}

function deltaText(value: number | null, unit: string): string | null {
  if (value === null) return null;
  const rounded = Math.round(value);
  if (rounded === 0) return null;
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded)} ${unit}`;
}

function lapCellValue(
  row: LapRow,
  column: LapColumnId,
  group: SportGroupId,
  unitSystem: UnitSystem,
): { value: string; sub: string | null } {
  const { stats } = row;
  switch (column) {
    case "duration":
      return {
        value: formatDuration(stats.durationSeconds),
        sub:
          row.delta.durationSeconds !== null && row.delta.durationSeconds !== 0
            ? formatSignedDuration(row.delta.durationSeconds)
            : null,
      };
    case "distance":
      return {
        value: formatLapDistance(stats.distanceMeters, unitSystem),
        sub: null,
      };
    case "power":
      return {
        value: stats.averageWatts !== null ? `${stats.averageWatts} W` : "—",
        sub: deltaText(row.delta.averageWatts, "W"),
      };
    case "heartRate":
      return {
        value:
          stats.averageHeartRate !== null
            ? `${stats.averageHeartRate} bpm`
            : "—",
        sub: deltaText(row.delta.averageHeartRate, "bpm"),
      };
    case "maxHeartRate":
      return {
        value:
          stats.maxHeartRate !== null ? `${stats.maxHeartRate} bpm` : "—",
        sub: null,
      };
    case "pace":
      return {
        value: formatLapPace(stats.averageSpeedMps, group, unitSystem) ?? "—",
        sub: null,
      };
    case "cadence": {
      const unit = group === "run" || group === "walk" ? "spm" : "rpm";
      const value =
        stats.averageCadence === null
          ? "—"
          : group === "run" || group === "walk"
            ? `${stats.averageCadence * 2} ${unit}`
            : `${stats.averageCadence} ${unit}`;
      return { value, sub: null };
    }
    case "elevation":
      return {
        value:
          stats.elevationGainMeters !== null
            ? `+${formatElevation(stats.elevationGainMeters, unitSystem)}`
            : "—",
        sub: null,
      };
    case "drift": {
      const drift = stats.driftPercent;
      const sub =
        row.delta.driftPercent !== null && row.delta.driftPercent !== 0
          ? `${row.delta.driftPercent > 0 ? "+" : "−"}${Math.abs(row.delta.driftPercent).toFixed(1)} pts`
          : null;
      return { value: formatLapDrift(drift), sub };
    }
  }
}

function overlayUnit(metric: LapOverlayMetric, unitSystem: UnitSystem): string {
  if (metric === "heartrate") return "bpm";
  if (metric === "watts") return "W";
  if (metric === "cadence") return "rpm";
  return unitSystem === "imperial" ? "mph" : "km/h";
}

function overlayTick(value: number, metric: LapOverlayMetric): string {
  if (metric === "speed") {
    return value.toFixed(1);
  }
  if (metric === "watts") return String(Math.round(value));
  if (metric === "cadence") return String(Math.round(value));
  return String(Math.round(value));
}

type OverlayRow = { percent: number } & Record<string, number | null>;

function LapOverlayTooltip({
  active,
  payload,
  unit,
  metric,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: OverlayRow }>;
  unit: string;
  metric: LapOverlayMetric;
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  const items = Object.entries(row)
    .filter(([key]) => key !== "percent")
    .map(([key, value]) => ({
      key,
      value:
        value === null || value === undefined
          ? "—"
          : `${metric === "speed" ? value.toFixed(1) : Math.round(value)} ${unit}`,
    }));
  return (
    <div className="min-w-[9rem] max-w-[15rem] rounded-2xl surface-3d px-3 py-2.5 text-xs shadow-panel">
      <p className="font-semibold text-on-surface">{row.percent}% of lap</p>
      <dl className="mt-2 space-y-1.5">
        {items.map((item, index) => (
          <div key={item.key} className="flex items-center justify-between gap-4">
            <dt className="flex min-w-0 items-center gap-1.5 text-muted">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: overlayColorVar(index) }}
              />
              <span className="truncate">{item.key}</span>
            </dt>
            <dd className="tnum shrink-0 font-semibold text-on-surface">
              {item.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * Laps and segments: accept or remove detected work intervals and climbs,
 * add custom laps, choose comparison columns, and overlay laps side by side.
 */
export function ActivityLapsPanel({
  activityId,
  streams,
  group,
  unitSystem,
  autoIntervals,
  climbs,
  selectedLapId,
  onSelectLap,
}: {
  activityId: string;
  streams: ActivityStreams;
  group: SportGroupId;
  unitSystem: UnitSystem;
  autoIntervals: readonly ActivityInterval[];
  climbs: readonly Climb[];
  selectedLapId: string | null;
  onSelectLap: (lap: ResolvedLap | null) => void;
}) {
  const {
    state,
    acceptSegment,
    removeSegment,
    restoreSegments,
    addLap,
    removeLap,
  } = useActivityLaps(activityId);

  const [columns, setColumns] = useState<LapColumnId[]>([
    ...DEFAULT_LAP_COLUMNS,
  ]);
  const [overlayMetric, setOverlayMetric] =
    useState<LapOverlayMetric>("heartrate");
  const [startMin, setStartMin] = useState("");
  const [endMin, setEndMin] = useState("");
  const [lapName, setLapName] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const detected = useMemo(
    () => buildDetectedSegments(autoIntervals, climbs, streams),
    [autoIntervals, climbs, streams],
  );
  const acceptedSet = useMemo(() => new Set(state.accepted), [state.accepted]);
  const removedSet = useMemo(() => new Set(state.removed), [state.removed]);

  const acceptedDetected = useMemo(
    () => detected.segments.filter((segment) => acceptedSet.has(segment.id)),
    [acceptedSet, detected.segments],
  );
  const pendingDetected = useMemo(
    () =>
      detected.segments.filter(
        (segment) =>
          !acceptedSet.has(segment.id) && !removedSet.has(segment.id),
      ),
    [acceptedSet, detected.segments, removedSet],
  );
  const removedDetected = useMemo(
    () => detected.segments.filter((segment) => removedSet.has(segment.id)),
    [detected.segments, removedSet],
  );

  const laps = useMemo<ResolvedLap[]>(() => {
    const accepted: ResolvedLap[] = acceptedDetected.map((segment) => ({
      id: segment.id,
      label: segment.label,
      startIndex: segment.startIndex,
      endIndex: segment.endIndex,
    }));
    const custom: ResolvedLap[] = state.custom.map((lap) => ({
      id: lap.id,
      label: lap.label,
      startIndex: lap.startIndex,
      endIndex: lap.endIndex,
    }));
    return [...accepted, ...custom].sort(
      (a, b) => a.startIndex - b.startIndex || a.endIndex - b.endIndex,
    );
  }, [acceptedDetected, state.custom]);

  const rows = useMemo(() => compareLaps(streams, laps), [laps, streams]);
  const customIds = useMemo(
    () => new Set(state.custom.map((lap) => lap.id)),
    [state.custom],
  );

  const overlay = useMemo(
    () => buildLapOverlay(streams, laps, overlayMetric),
    [laps, overlayMetric, streams],
  );
  const overlayRows = useMemo<OverlayRow[]>(() => {
    if (!overlay) return [];
    const speedFactor =
      overlay.metric === "speed"
        ? unitSystem === "imperial"
          ? 2.236_936
          : 3.6
        : 1;
    return overlay.percent.map((percent, index) => {
      const row: OverlayRow = { percent };
      for (const series of overlay.series) {
        const value = series.values[index];
        row[series.label] =
          value === undefined || value === null
            ? null
            : overlay.metric === "speed"
              ? Math.round(value * speedFactor * 10) / 10
              : value;
      }
      return row;
    });
  }, [overlay, unitSystem]);

  const selectedLap = laps.find((lap) => lap.id === selectedLapId) ?? null;
  const totalDuration = streams.time[streams.time.length - 1] ?? 0;

  function toggleColumn(column: LapColumnId) {
    setColumns((current) => {
      if (current.includes(column)) {
        return current.length === 1
          ? current
          : current.filter((item) => item !== column);
      }
      return LAP_COLUMN_OPTIONS.map((option) => option.id).filter(
        (id) => id === column || current.includes(id),
      );
    });
  }

  function submitLap(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const startValue = Number(startMin);
    const endValue = Number(endMin);
    if (!Number.isFinite(startValue) || !Number.isFinite(endValue)) {
      setFormError("Enter a start and end time in minutes.");
      return;
    }
    const range = lapRangeFromTimes(streams, startValue * 60, endValue * 60);
    if (!range) {
      setFormError(
        "Pick a start and end inside the workout, at least 5 seconds apart.",
      );
      return;
    }
    const label = lapName.trim() || `Lap ${state.custom.length + 1}`;
    const added = addLap({ label, ...range });
    if (!added) {
      setFormError("Could not save this lap. Check that site storage is allowed.");
      return;
    }
    setFormError(null);
    setStartMin("");
    setEndMin("");
    setLapName("");
  }

  function useSelectedTimes() {
    if (!selectedLap) return;
    const start = streams.time[selectedLap.startIndex] ?? 0;
    const end = streams.time[selectedLap.endIndex] ?? start;
    setStartMin((start / 60).toFixed(1));
    setEndMin((end / 60).toFixed(1));
    setFormError(null);
  }

  const overlayUnitLabel = overlayUnit(overlayMetric, unitSystem);

  return (
    <section
      aria-labelledby="laps-heading"
      className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel sm:p-8"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-container text-muted">
          <Flag aria-hidden="true" className="size-5" strokeWidth={1.8} />
        </span>
        <div className="min-w-0">
          <h2
            id="laps-heading"
            className="display-title text-[1.35rem] leading-tight text-on-surface"
          >
            Laps and segments
          </h2>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">
            Accept or remove detected work intervals and climbs, add your own
            laps by time, and compare laps side by side. Choices stay in this
            browser.
          </p>
        </div>
      </div>

      <div className="mt-5">
        <h3 className="text-sm font-semibold text-on-surface">
          Detected segments
        </h3>
        {detected.segments.length === 0 ? (
          <p className="mt-2 rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-3 text-sm leading-relaxed text-muted">
            No work intervals or climbs were detected in this activity. Add a
            custom lap below.
          </p>
        ) : pendingDetected.length === 0 && acceptedDetected.length === 0 ? (
          <p className="mt-2 rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-3 text-sm text-muted">
            All detected segments were removed.
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-outline rounded-xl border border-outline">
            {[...acceptedDetected, ...pendingDetected]
              .sort(
                (a, b) =>
                  a.startIndex - b.startIndex || a.endIndex - b.endIndex,
              )
              .map((segment) => {
                const accepted = acceptedSet.has(segment.id);
                const meta = [
                  formatLapRange(streams, segment),
                  segment.durationSeconds !== null
                    ? formatDuration(segment.durationSeconds)
                    : null,
                  segment.kind === "climb" ? "Climb" : "Work interval",
                  segment.averageWatts !== null
                    ? `${segment.averageWatts} W`
                    : null,
                  segment.averageHeartRate !== null
                    ? `${segment.averageHeartRate} bpm`
                    : null,
                  segment.elevationGainMeters !== null
                    ? `+${formatElevation(segment.elevationGainMeters, unitSystem)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <li
                    key={segment.id}
                    className="flex flex-wrap items-center gap-2 px-3.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1 basis-44">
                      <p className="text-sm font-medium text-on-surface">
                        {segment.label}
                      </p>
                      <p className="tnum mt-0.5 text-xs text-muted">{meta}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {accepted ? (
                        <>
                          <span className="rounded-full bg-secondary-container px-2 py-0.5 text-[0.68rem] font-semibold text-on-secondary-container">
                            Accepted
                          </span>
                          <button
                            type="button"
                            onClick={() => removeSegment(segment.id)}
                            aria-label={`Remove ${segment.label}`}
                            className={FIELD_BUTTON}
                          >
                            <X aria-hidden="true" className="size-4" />
                          </button>
                        </>
                      ) : (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => acceptSegment(segment.id)}
                          >
                            <Check aria-hidden="true" className="size-3.5" />
                            Accept
                          </Button>
                          <button
                            type="button"
                            onClick={() => removeSegment(segment.id)}
                            aria-label={`Remove ${segment.label}`}
                            className={FIELD_BUTTON}
                          >
                            <X aria-hidden="true" className="size-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
          </ul>
        )}
        {removedDetected.length > 0 ? (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted">
              {removedDetected.length} detected{" "}
              {removedDetected.length === 1 ? "segment" : "segments"} removed.
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={restoreSegments}
            >
              <RotateCcw aria-hidden="true" className="size-3.5" />
              Restore removed
            </Button>
          </div>
        ) : null}
        {detected.segments.length > 0 &&
        acceptedDetected.length === 0 &&
        pendingDetected.length === 0 ? null : detected.segments.length > 0 ? (
          <p className="mt-2 text-xs leading-relaxed text-muted">
            Accept a segment to compare it as a lap. Accepted and custom laps
            show in the table below.
          </p>
        ) : null}
      </div>

      <form
        onSubmit={submitLap}
        className="mt-5 rounded-xl border border-outline bg-surface-muted/30 p-4"
        aria-label="Add a custom lap"
      >
        <h3 className="text-sm font-semibold text-on-surface">Add a custom lap</h3>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">
          Enter the start and end in minutes from the start of the workout
          (workout length {formatDuration(totalDuration)}).
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_7rem_7rem_auto] sm:items-end">
          <label className="block min-w-0">
            <span className="mb-1 block text-xs font-medium text-muted">
              Lap name (optional)
            </span>
            <input
              type="text"
              value={lapName}
              onChange={(event) => setLapName(event.target.value)}
              maxLength={40}
              placeholder="e.g. Big climb"
              autoComplete="off"
              className={inputClassName(false, "h-9 text-sm")}
            />
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-xs font-medium text-muted">
              Start (min)
            </span>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              step={0.1}
              value={startMin}
              onChange={(event) => setStartMin(event.target.value)}
              placeholder="12"
              className={inputClassName(false, "tnum h-9 text-sm")}
            />
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-xs font-medium text-muted">
              End (min)
            </span>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              step={0.1}
              value={endMin}
              onChange={(event) => setEndMin(event.target.value)}
              placeholder="17.5"
              className={inputClassName(false, "tnum h-9 text-sm")}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" size="sm">
              <Plus aria-hidden="true" className="size-3.5" />
              Add lap
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={useSelectedTimes}
              disabled={!selectedLap}
            >
              Use selected lap
            </Button>
          </div>
        </div>
        {formError ? (
          <p role="alert" className="mt-2 text-xs font-medium text-primary">
            {formError}
          </p>
        ) : null}
      </form>

      <div className="mt-5 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-on-surface">Lap comparison</h3>
          {selectedLap ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onSelectLap(null)}
            >
              Clear lap highlight
            </Button>
          ) : null}
        </div>
        {rows.length === 0 ? (
          <p className="mt-2 rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-3 text-sm leading-relaxed text-muted">
            Accept a detected segment or add a custom lap to compare laps. Pick
            a lap row to highlight it on the charts and route map.
          </p>
        ) : (
          <>
            <fieldset className="mt-2">
              <legend className="text-xs font-medium text-muted">Columns</legend>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {LAP_COLUMN_OPTIONS.map((option) => {
                  const active = columns.includes(option.id);
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleColumn(option.id)}
                      className={cn(
                        "inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                        active
                          ? "border-transparent bg-on-surface text-surface"
                          : "border-outline-strong bg-surface text-muted hover:bg-surface-muted hover:text-on-surface",
                      )}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <p className="mt-3 text-xs leading-relaxed text-muted">
              Drift compares power (or pace when there is no power) per
              heartbeat in the second half of a lap with the first half.
              Positive means you slowed or needed more heart rate for the same
              work. Changes in the small line are against the first lap.
            </p>

            <div className="mt-2 max-w-full overflow-x-auto rounded-xl border border-outline">
              <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
                <caption className="sr-only">
                  Lap comparison with selected columns
                </caption>
                <thead>
                  <tr className="border-b border-outline bg-surface-muted/60 text-xs text-muted">
                    <th scope="col" className="px-3 py-2 font-medium">
                      Lap
                    </th>
                    {columns.map((column) => (
                      <th
                        key={column}
                        scope="col"
                        className="whitespace-nowrap px-3 py-2 font-medium"
                      >
                        {
                          LAP_COLUMN_OPTIONS.find(
                            (option) => option.id === column,
                          )?.label
                        }
                      </th>
                    ))}
                    <th scope="col" className="px-3 py-2 font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline">
                  {rows.map((row) => {
                    const selected = row.id === selectedLapId;
                    const lap = laps.find((item) => item.id === row.id);
                    const custom = customIds.has(row.id);
                    return (
                      <tr
                        key={row.id}
                        className={selected ? "bg-primary-container/50" : undefined}
                      >
                        <th scope="row" className="px-3 py-2 font-normal">
                          <button
                            type="button"
                            aria-pressed={selected}
                            onClick={() =>
                              onSelectLap(selected ? null : (lap ?? null))
                            }
                            className="text-left font-semibold text-on-surface underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          >
                            {row.label}
                          </button>
                          <span className="tnum mt-0.5 block whitespace-nowrap text-xs text-muted">
                            {formatLapRange(streams, row.range)}
                          </span>
                        </th>
                        {columns.map((column) => {
                          const cell = lapCellValue(row, column, group, unitSystem);
                          return (
                            <td
                              key={column}
                              className="tnum whitespace-nowrap px-3 py-2 align-top text-on-surface"
                            >
                              {cell.value}
                              {cell.sub ? (
                                <span className="mt-0.5 block text-xs text-muted">
                                  {cell.sub}
                                </span>
                              ) : null}
                            </td>
                          );
                        })}
                        <td className="px-2 py-2 text-right">
                          {custom ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (selected) onSelectLap(null);
                                removeLap(row.id);
                              }}
                              aria-label={`Delete ${row.label}`}
                              className={FIELD_BUTTON}
                            >
                              <Trash2 aria-hidden="true" className="size-4" />
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {rows.length >= 2 ? (
        <div className="mt-6 min-w-0 border-t border-outline pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-on-surface">Lap overlay</h3>
            <div className="min-w-0 max-w-full">
              <span id="lap-overlay-metric-label" className="sr-only">
                Overlay metric
              </span>
              <SegmentedControl<LapOverlayMetric>
                name="lap-overlay-metric"
                value={overlayMetric}
                labelledBy="lap-overlay-metric-label"
                options={LAP_OVERLAY_METRICS.map((metric) => ({
                  value: metric.id,
                  label: metric.label,
                }))}
                onChange={setOverlayMetric}
              />
            </div>
          </div>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">
            Each lap is stretched to the same 0–100% width, so laps of
            different length sit side by side and show pacing or heart rate
            drift.
          </p>
          {overlay && overlayRows.length > 0 ? (
            <>
              <ul
                aria-label="Lap overlay legend"
                className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted"
              >
                {overlay.series.map((series, index) => (
                  <li
                    key={series.id}
                    className="inline-flex items-center gap-1.5"
                  >
                    <span
                      aria-hidden="true"
                      className="h-0.5 w-4 rounded-full"
                      style={{ backgroundColor: overlayColorVar(index) }}
                    />
                    {series.label}
                  </li>
                ))}
                <li className="text-muted">Values in {overlayUnitLabel}</li>
              </ul>
              <div className="mt-2 h-[240px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={overlayRows}
                    margin={{ top: 8, right: 12, bottom: 4, left: 0 }}
                  >
                    <CartesianGrid
                      stroke="var(--chart-grid)"
                      strokeDasharray="3 3"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="percent"
                      type="number"
                      domain={[0, 100]}
                      ticks={[0, 25, 50, 75, 100]}
                      tickFormatter={(value: number) => `${value}%`}
                      tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                      stroke="var(--chart-axis)"
                    />
                    <YAxis
                      width={44}
                      tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                      stroke="var(--chart-axis)"
                      tickFormatter={(value: number) =>
                        overlayTick(value, overlay.metric)
                      }
                      domain={["auto", "auto"]}
                    />
                    <Tooltip
                      content={
                        <LapOverlayTooltip
                          unit={overlayUnitLabel}
                          metric={overlay.metric}
                        />
                      }
                      cursor={{ stroke: "var(--chart-axis)", strokeWidth: 1 }}
                    />
                    {overlay.series.map((series, index) => (
                      <Line
                        key={series.id}
                        type="monotone"
                        dataKey={series.label}
                        name={series.label}
                        stroke={overlayColorVar(index)}
                        strokeWidth={2}
                        dot={false}
                        connectNulls
                        isAnimationActive={false}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </>
          ) : (
            <p className="mt-3 rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-3 text-sm text-muted">
              This channel has no data for these laps. Pick another metric.
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}
