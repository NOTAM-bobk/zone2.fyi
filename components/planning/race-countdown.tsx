"use client";

import { Flag } from "lucide-react";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useTodayKey } from "@/hooks/use-today-key";
import { formatDayShort } from "@/lib/calendar-format";
import {
  daysToRace,
  raceCountdownText,
  raceDistanceLabel,
} from "@/lib/training-profile";

/**
 * Race-day countdown from the onboarding goal. It updates when a plan builder
 * run saves a new race date and distance to the training profile.
 */
export function RaceCountdown() {
  const { preferences } = usePreferences();
  const todayKey = useTodayKey();
  const profile = preferences.trainingProfile;
  if (
    !todayKey ||
    !profile ||
    profile.goal !== "race" ||
    !profile.raceDate
  ) {
    return null;
  }
  const days = daysToRace(profile.raceDate, todayKey);
  const countdown = raceCountdownText(profile.raceDate, todayKey);
  if (days === null || countdown === null) return null;
  const distance = raceDistanceLabel(profile.raceTemplateId);

  return (
    <section
      aria-label="Race countdown"
      className="rounded-2xl surface-3d px-4 py-3.5 shadow-panel sm:px-5"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span
          aria-hidden="true"
          className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary-container text-on-primary-container"
        >
          <Flag className="size-4" strokeWidth={1.9} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-muted">
            {distance ? `Race countdown · ${distance}` : "Race countdown"}
          </p>
          <p className="mt-0.5 text-sm font-semibold text-on-surface">
            {formatDayShort(profile.raceDate, true)}
          </p>
        </div>
        <div className="text-right">
          <p className="display-number text-[1.6rem] leading-none text-on-surface tnum">
            {days}
          </p>
          <p className="mt-1 text-[0.68rem] font-medium text-muted">
            {days === 0 ? "Race day is today" : days === 1 ? "day to go" : "days to go"}
          </p>
        </div>
      </div>
    </section>
  );
}
