"use client";

import { useId, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { formatDayShort } from "@/lib/calendar-format";
import type { DateKey } from "@/lib/date-keys";
import type { SportPersonalRecords } from "@/lib/fitness-prs";
import { formatPersonalRecordTime } from "@/lib/fitness-prs";
import {
  projectRaceTime,
  RACE_PROJECTION_DEFAULT_TARGET,
  RACE_PROJECTION_SPORTS,
  RACE_PROJECTION_SPORT_LABELS,
  RACE_PROJECTION_TARGETS,
  raceProjectionTarget,
  type RaceProjectionSport,
} from "@/lib/race-projection";
import { formatPace, formatSwimPace, type UnitSystem } from "@/lib/units";
import { cn } from "@/lib/utils";

function formatPercent(value: number): string {
  const rounded = Math.abs(value).toFixed(1).replace(/\.0$/, "");
  return `${rounded}%`;
}

function formEffectText(value: number): string {
  if (Math.abs(value) < 0.05) return "no change";
  return value < 0 ? `${formatPercent(value)} faster` : `${formatPercent(value)} slower`;
}

function signedForm(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return rounded > 0 ? `+${text}` : text;
}

/**
 * Enter the race (sport and distance) and get a finish-time estimate from the
 * athlete's recent best, Riegel scaling, and the projected race-day form.
 */
export function RaceTimeProjection({
  recentRecords,
  allTimeRecords,
  defaultSport,
  defaultDistanceId,
  raceDayForm,
  targetDate,
  unitSystem,
  loading = false,
  failed = false,
}: {
  recentRecords: readonly SportPersonalRecords[];
  allTimeRecords: readonly SportPersonalRecords[];
  defaultSport: RaceProjectionSport;
  defaultDistanceId: string;
  /** Projected form (TSB) on the target date, or null when unavailable. */
  raceDayForm: number | null;
  targetDate: DateKey | null;
  unitSystem: UnitSystem;
  loading?: boolean;
  failed?: boolean;
}) {
  const [sportChoice, setSportChoice] = useState<RaceProjectionSport | null>(
    null,
  );
  const [distanceChoice, setDistanceChoice] = useState<string | null>(null);
  const sportNameId = useId();
  const distanceLabelId = useId();
  const headingId = useId();

  const sport = sportChoice ?? defaultSport;
  const targets = RACE_PROJECTION_TARGETS[sport];
  // The saved default distance only applies to the default sport; another
  // sport starts on its own default distance.
  const effectiveTarget = raceProjectionTarget(
    sport,
    distanceChoice ??
      (sport === defaultSport
        ? defaultDistanceId
        : RACE_PROJECTION_DEFAULT_TARGET[sport]),
  );

  const projection = projectRaceTime({
    sport,
    target: effectiveTarget,
    recent: recentRecords,
    allTime: allTimeRecords,
    raceDayForm,
  });

  const sportOptions = RACE_PROJECTION_SPORTS.map((item) => ({
    value: item,
    label: RACE_PROJECTION_SPORT_LABELS[item],
  }));

  const paceText = projection
    ? sport === "swim"
      ? formatSwimPace(
          projection.projectedSeconds / (effectiveTarget.distanceMeters / 100),
          unitSystem,
        )
      : formatPace(projection.paceSecondsPerKm, unitSystem)
    : null;

  const anchorSourceText =
    projection?.anchor.source === "recent"
      ? "Last 90 days"
      : "All-time best";

  return (
    <div className="mt-5 border-t border-outline pt-5">
      <div>
        <h3
          id={headingId}
          className="text-sm font-semibold text-on-surface"
        >
          Race time projection
        </h3>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">
          Pick the race. Your recent best is scaled with Riegel and adjusted
          for your projected race-day form.
        </p>
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-x-5 gap-y-3">
        <div>
          <span id={sportNameId} className="sr-only">
            Race sport
          </span>
          <SegmentedControl<RaceProjectionSport>
            name="race-time-sport"
            value={sport}
            options={sportOptions}
            onChange={(next) => {
              setSportChoice(next);
              setDistanceChoice(null);
            }}
            labelledBy={sportNameId}
          />
        </div>
        <div>
          <span id={distanceLabelId} className="sr-only">
            Race distance
          </span>
          <div
            role="radiogroup"
            aria-labelledby={distanceLabelId}
            className="flex flex-wrap gap-2"
          >
            {targets.map((item) => {
              const active = item.id === effectiveTarget.id;
              return (
                <label
                  key={item.id}
                  className={cn(
                    "inline-flex min-h-9 cursor-pointer select-none items-center rounded-full border px-3.5 text-[0.8125rem] font-medium leading-none transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                    active
                      ? "border-primary bg-primary text-on-primary"
                      : "border-outline bg-surface text-on-surface hover:border-outline-strong hover:bg-surface-muted",
                  )}
                >
                  <input
                    type="radio"
                    name="race-time-distance"
                    value={item.id}
                    checked={active}
                    onChange={() => setDistanceChoice(item.id)}
                    className="sr-only"
                  />
                  {item.label}
                </label>
              );
            })}
          </div>
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-outline bg-surface-muted/40 p-4">
        {loading ? (
          <div aria-busy="true" aria-label="Loading race time projection">
            <span className="sr-only">Loading race time projection...</span>
            <div className="grid gap-4 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.4fr)]">
              <div>
                <Skeleton className="h-3 w-24" rounded="md" />
                <Skeleton className="mt-2 h-9 w-36" rounded="md" />
                <Skeleton className="mt-2 h-3 w-28" rounded="md" />
              </div>
              <div className="space-y-2">
                <Skeleton className="h-3.5 w-full" rounded="md" />
                <Skeleton className="h-3.5 w-4/5" rounded="md" />
                <Skeleton className="h-3.5 w-3/5" rounded="md" />
              </div>
            </div>
          </div>
        ) : failed ? (
          <p role="alert" className="text-sm text-muted">
            Something&apos;s not right. Your recent sessions could not load, so
            the time projection is not ready yet.
          </p>
        ) : projection ? (
          <div className="grid gap-4 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.4fr)] sm:gap-6">
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted">
                Projected {effectiveTarget.label} time
                {sport === "swim" ? "" : ` · ${RACE_PROJECTION_SPORT_LABELS[sport]}`}
              </p>
              <p className="figure mt-1 text-[1.9rem] font-semibold leading-none text-on-surface">
                {formatPersonalRecordTime(projection.projectedSeconds)}
              </p>
              <p className="tnum mt-2 text-xs text-muted">
                {paceText}
                {targetDate
                  ? ` · for ${formatDayShort(targetDate, true)}`
                  : null}
              </p>
            </div>
            <ul className="min-w-0 space-y-1.5 text-xs leading-relaxed text-muted">
              <li>
                <span className="font-medium text-on-surface">
                  {anchorSourceText}:
                </span>{" "}
                {projection.anchor.label}{" "}
                {formatPersonalRecordTime(projection.anchor.timeSeconds)}
                {projection.anchor.date
                  ? ` on ${formatDayShort(projection.anchor.date, true)}`
                  : ""}
                {projection.anchor.activityName
                  ? ` · ${projection.anchor.activityName}`
                  : ""}
              </li>
              {!projection.exactDistance ? (
                <li>
                  <span className="font-medium text-on-surface">
                    Riegel to {effectiveTarget.label}:
                  </span>{" "}
                  {formatPersonalRecordTime(projection.scaledSeconds)}
                </li>
              ) : null}
              <li>
                <span className="font-medium text-on-surface">
                  Race-day form
                  {projection.formValue !== null
                    ? ` ${signedForm(projection.formValue)}`
                    : ""}
                  :
                </span>{" "}
                {projection.formValue === null
                  ? "no adjustment (form data is missing)"
                  : formEffectText(projection.formAdjustmentPercent)}
              </li>
            </ul>
          </div>
        ) : (
          <p className="text-sm leading-relaxed text-muted">
            No {RACE_PROJECTION_SPORT_LABELS[sport].toLowerCase()} session is
            logged yet. Log a session with distance and time to get a{" "}
            {effectiveTarget.label} projection.
          </p>
        )}
      </div>
      <p className="mt-2 text-[0.7rem] leading-relaxed text-muted">
        Estimates assume even effort and similar conditions. Course, weather,
        and fuelling can change the result.
      </p>
    </div>
  );
}
