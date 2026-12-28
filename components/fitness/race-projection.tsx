"use client";

import Link from "next/link";
import { RaceTimeProjection } from "@/components/fitness/race-time-projection";
import { SectionError } from "@/components/fitness/section-error";
import {
  FORM_TONE_CLASS,
  RAMP_TONE_CLASS,
} from "@/components/fitness/metric-tones";
import { AnimatedValue } from "@/components/ui/animated-value";
import { inputClassName } from "@/components/ui/secret-input";
import { Skeleton } from "@/components/ui/skeleton";
import { StatHelp } from "@/components/ui/stat-help";
import { formatDayShort } from "@/lib/calendar-format";
import type { DateKey } from "@/lib/date-keys";
import type { SportPersonalRecords } from "@/lib/fitness-prs";
import type { RaceProjectionSport } from "@/lib/race-projection";
import type { UnitSystem } from "@/lib/units";
import {
  describeForm,
  describeRampRate,
  formatOneDecimal,
  formatSigned,
  PMC_PROJECTION_DEFAULT_DAYS,
  type PmcAnchor,
  type PmcProjection,
  type PmcSummary,
  type PmcUpcomingRace,
} from "@/lib/fitness";
import { cn } from "@/lib/utils";

const loadFormat = new Intl.NumberFormat("en-US");
const PROJECTION_WEEKS = PMC_PROJECTION_DEFAULT_DAYS / 7;

function formatDelta(target: number | null, today: number | null): string | null {
  if (target === null || today === null) return null;
  return formatSigned(target - today);
}

function daysAwayText(days: number): string {
  if (days === 0) return "today";
  return days === 1 ? "1 day from today" : `${days} days from today`;
}

type ProjectionValues = {
  ctl: number | null;
  atl: number | null;
  form: number | null;
  rampRate: number | null;
};

/**
 * Race-day (or horizon-end) readout for the PMC projection. The big numbers
 * are the projected values at the target date; the line under each number
 * compares them with today. Below them, the athlete can pick the race sport
 * and distance to get a finish-time estimate from recent bests and projected
 * race-day form.
 */
export function RaceProjection({
  races,
  selectedRace,
  onSelectRace,
  projection,
  current,
  anchor,
  pending,
  error,
  onRetry,
  isRetrying,
  recentRecords,
  allTimeRecords,
  recordsPending,
  recordsError,
  unitSystem,
  defaultSport,
  defaultDistanceId,
}: {
  races: readonly PmcUpcomingRace[];
  selectedRace: PmcUpcomingRace | null;
  onSelectRace: (raceId: string) => void;
  projection: PmcProjection | null;
  current: PmcSummary | null;
  anchor: PmcAnchor | null;
  pending: boolean;
  error: Error | null;
  onRetry: () => void;
  isRetrying: boolean;
  recentRecords: readonly SportPersonalRecords[];
  allTimeRecords: readonly SportPersonalRecords[];
  recordsPending: boolean;
  recordsError: boolean;
  unitSystem: UnitSystem;
  defaultSport: RaceProjectionSport;
  defaultDistanceId: string;
}) {
  const lastPoint =
    projection && projection.points.length > 0
      ? projection.points[projection.points.length - 1]
      : null;

  let targetDate: DateKey | null = null;
  let target: ProjectionValues = {
    ctl: null,
    atl: null,
    form: null,
    rampRate: null,
  };
  if (selectedRace) {
    targetDate = selectedRace.date;
    if (lastPoint && lastPoint.date === selectedRace.date) {
      target = {
        ctl: lastPoint.ctl,
        atl: lastPoint.atl,
        form: lastPoint.form,
        rampRate: lastPoint.rampRate,
      };
    } else if (anchor && anchor.date === selectedRace.date) {
      const ctl = current?.ctl ?? anchor.ctl;
      const atl = current?.atl ?? anchor.atl;
      target = {
        ctl,
        atl,
        form:
          current?.form ?? Math.round((ctl - atl) * 10) / 10,
        rampRate: current?.rampRate ?? null,
      };
    }
  } else if (projection && lastPoint) {
    targetDate = lastPoint.date;
    target = {
      ctl: lastPoint.ctl,
      atl: lastPoint.atl,
      form: lastPoint.form,
      rampRate: lastPoint.rampRate,
    };
  }

  const todayCtl = current?.ctl ?? anchor?.ctl ?? null;
  const todayAtl = current?.atl ?? anchor?.atl ?? null;
  const todayForm =
    current?.form ??
    (todayCtl !== null && todayAtl !== null
      ? Math.round((todayCtl - todayAtl) * 10) / 10
      : null);
  const todayRamp = current?.rampRate ?? null;

  const targetFormState = describeForm(target.form);
  const targetRampState = describeRampRate(target.rampRate);

  const stats: {
    key: string;
    label: string;
    helpLabel: string;
    help: string;
    value: string;
    todayText: string;
    changeText: string | null;
    status?: string;
    statusClass?: string;
  }[] = [
    {
      key: "fitness",
      label: "Fitness",
      helpLabel: "Projected fitness (CTL)",
      help: "Fitness (CTL) is your rolling 42-day training load. Planned load raises it and rest days lower it slowly.",
      value: formatOneDecimal(target.ctl),
      todayText: formatOneDecimal(todayCtl),
      changeText: formatDelta(target.ctl, todayCtl),
    },
    {
      key: "fatigue",
      label: "Fatigue",
      helpLabel: "Projected fatigue (ATL)",
      help: "Fatigue (ATL) is your rolling 7-day training load. It follows planned load closely and falls fast on rest days.",
      value: formatOneDecimal(target.atl),
      todayText: formatOneDecimal(todayAtl),
      changeText: formatDelta(target.atl, todayAtl),
    },
    {
      key: "form",
      label: "Form",
      helpLabel: "Projected form (TSB)",
      help: "Form (TSB) is fitness minus fatigue. Positive values mean fresher legs at the start of the day.",
      value: target.form === null ? "—" : formatSigned(target.form),
      todayText: todayForm === null ? "—" : formatSigned(todayForm),
      changeText: formatDelta(target.form, todayForm),
      status: targetFormState?.label,
      statusClass: targetFormState
        ? FORM_TONE_CLASS[targetFormState.tone]
        : undefined,
    },
    {
      key: "ramp",
      label: "Ramp rate",
      helpLabel: "Projected ramp rate",
      help: "Ramp rate is the change in fitness over a week. A slow, steady rise is easier to hold. A fast rise raises injury risk.",
      value:
        target.rampRate === null ? "—" : formatSigned(target.rampRate),
      todayText: todayRamp === null ? "—" : formatSigned(todayRamp),
      changeText: formatDelta(target.rampRate, todayRamp),
      status: targetRampState?.label,
      statusClass: targetRampState
        ? RAMP_TONE_CLASS[targetRampState.tone]
        : undefined,
    },
  ];

  const notes: string[] = [];
  if (selectedRace && selectedRace.daysAway === 0) {
    notes.push("Race day is today, so no future days are projected.");
  } else if (projection) {
    if (projection.sessionsWithLoad > 0) {
      notes.push(
        `${projection.sessionsWithLoad} planned ${
          projection.sessionsWithLoad === 1 ? "event adds" : "events add"
        } ${loadFormat.format(
          Math.round(projection.totalPlannedLoad),
        )} load ${selectedRace ? "before race day" : "over the window"}. Load is applied on each event's start day, and days without planned load count as rest days.`,
      );
    } else {
      notes.push(
        "No planned event has a load target in this window, so every day counts as a rest day.",
      );
    }
    if (projection.sessionsWithoutLoad > 0) {
      notes.push(
        `${projection.sessionsWithoutLoad} planned ${
          projection.sessionsWithoutLoad === 1 ? "event has" : "events have"
        } no load target and ${
          projection.sessionsWithoutLoad === 1 ? "is" : "are"
        } not included.`,
      );
    }
    if (selectedRace && selectedRace.daysAway > 0) {
      notes.push(
        "Race-day load is left out, so these values show your freshness at the start line.",
      );
    }
  }

  return (
    <section
      aria-labelledby="projection-heading"
      className="rounded-2xl surface-3d p-4 shadow-panel transition-[border-color] duration-200 hover:border-outline-strong sm:p-6"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2
            id="projection-heading"
            className="display-title text-[1.35rem] text-on-surface"
          >
            {selectedRace ? "Race day projection" : "Training projection"}
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            {selectedRace
              ? "Planned load moves your fitness and freshness toward race day."
              : `Planned load carried forward over the next ${PROJECTION_WEEKS} weeks.`}
          </p>
        </div>
        {races.length > 1 && selectedRace ? (
          <div className="flex min-w-0 flex-col gap-1 sm:items-end">
            <label
              htmlFor="projection-race"
              className="text-[0.68rem] font-medium text-muted"
            >
              Race
            </label>
            <select
              id="projection-race"
              value={selectedRace.id}
              onChange={(event) => onSelectRace(event.target.value)}
              className={cn(
                inputClassName(),
                "h-9 w-auto max-w-full py-0 text-sm",
              )}
            >
              {races.map((race) => (
                <option key={race.id} value={race.id}>
                  {race.name} · {formatDayShort(race.date)}
                </option>
              ))}
            </select>
          </div>
        ) : selectedRace ? (
          <div className="min-w-0 sm:text-right">
            <p className="truncate text-sm font-medium text-on-surface">
              {selectedRace.name}
            </p>
            <p className="text-xs text-muted">
              {formatDayShort(selectedRace.date, true)}
            </p>
          </div>
        ) : null}
      </div>

      {pending ? (
        <div
          aria-busy="true"
          aria-label="Loading race projection"
          className="mt-4"
        >
          <span className="sr-only">Loading race projection...</span>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="h-28 w-full" rounded="xl" />
            ))}
          </div>
        </div>
      ) : error ? (
        <div className="mt-4">
          <SectionError
            title="Race projection could not load"
            error={error}
            onRetry={onRetry}
            isRetrying={isRetrying}
          />
        </div>
      ) : !targetDate || target.ctl === null ? (
        <p className="mt-4 text-sm text-muted">
          Race day projection needs fitness (CTL) and fatigue (ATL) values for
          the same day.
        </p>
      ) : (
        <>
          <p className="mt-4 text-xs text-muted">
            Projected for{" "}
            <span className="font-medium text-on-surface">
              {formatDayShort(targetDate, true)}
            </span>{" "}
            ·{" "}
            {selectedRace
              ? daysAwayText(selectedRace.daysAway)
              : `${PROJECTION_WEEKS} weeks from today`}
          </p>
          <dl className="mt-2.5 grid gap-px overflow-hidden rounded-xl bg-outline sm:grid-cols-2 lg:grid-cols-4">
            {stats.map((stat) => (
              <div key={stat.key} className="min-w-0 bg-surface p-3.5 sm:p-4">
                <div className="flex items-start justify-between gap-2">
                  <dt className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted">
                    {stat.label}
                    <StatHelp label={stat.helpLabel}>{stat.help}</StatHelp>
                  </dt>
                  {stat.status ? (
                    <span
                      className={cn(
                        "shrink-0 rounded-md px-1.5 py-1 text-[0.65rem] font-medium leading-none",
                        stat.statusClass,
                      )}
                    >
                      {stat.status}
                    </span>
                  ) : null}
                </div>
                <dd className="mt-2">
                  <AnimatedValue
                    text={stat.value}
                    className="display-number block text-[1.65rem] leading-none text-on-surface"
                  />
                  <p className="tnum mt-1.5 text-xs text-muted">
                    Today{" "}
                    <span className="text-on-surface">{stat.todayText}</span>
                    {stat.changeText ? <> · {stat.changeText}</> : null}
                  </p>
                </dd>
              </div>
            ))}
          </dl>
          {notes.length > 0 ? (
            <ul className="mt-3 space-y-1 text-xs leading-relaxed text-muted">
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          ) : null}
          <RaceTimeProjection
            recentRecords={recentRecords}
            allTimeRecords={allTimeRecords}
            defaultSport={defaultSport}
            defaultDistanceId={defaultDistanceId}
            raceDayForm={target.form}
            targetDate={targetDate}
            unitSystem={unitSystem}
            loading={recordsPending}
            failed={recordsError}
          />
          {!selectedRace ? (
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              Add a race within 6 months to your calendar to see a race-day
              projection.{" "}
              <Link
                href="/calendar"
                className="font-medium text-on-surface underline decoration-outline-strong underline-offset-2 transition-colors hover:decoration-on-surface"
              >
                Open calendar
              </Link>
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
