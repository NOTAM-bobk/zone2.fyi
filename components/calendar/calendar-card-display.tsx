"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { DateKey } from "@/lib/date-keys";
import {
  getActivityCardStats,
  type ActivityCardStat,
} from "@/lib/calendar-card-stats";
import type { ActivitySummary } from "@/lib/intervals/types";
import type { ComplianceState, EventCompliance } from "@/lib/planning";
import type { UnitSystem } from "@/lib/units";
import { cn } from "@/lib/utils";

/**
 * Calendar card display choices from the calendar settings dropdown, plus
 * the actual vs planned numbers the cards need to show a percentage.
 */
export type CalendarCardDisplay = {
  largeDayCards: boolean;
  largeActivityCards: boolean;
  showCompliancePercent: boolean;
  /** Compliance of the planned event each activity was matched to. */
  complianceByActivity: ReadonlyMap<string, EventCompliance>;
  /** Actual vs planned percentage for each day with finished plans. */
  complianceByDate: ReadonlyMap<DateKey, number>;
};

const EMPTY_ACTIVITY_MAP: ReadonlyMap<string, EventCompliance> = new Map();
const EMPTY_DATE_MAP: ReadonlyMap<DateKey, number> = new Map();

const DEFAULT_DISPLAY: CalendarCardDisplay = {
  largeDayCards: false,
  largeActivityCards: false,
  showCompliancePercent: false,
  complianceByActivity: EMPTY_ACTIVITY_MAP,
  complianceByDate: EMPTY_DATE_MAP,
};

const CalendarCardDisplayContext =
  createContext<CalendarCardDisplay>(DEFAULT_DISPLAY);

export function CalendarCardDisplayProvider({
  value,
  children,
}: {
  value: CalendarCardDisplay;
  children: ReactNode;
}) {
  return (
    <CalendarCardDisplayContext.Provider value={value}>
      {children}
    </CalendarCardDisplayContext.Provider>
  );
}

export function useCalendarCardDisplay(): CalendarCardDisplay {
  return useContext(CalendarCardDisplayContext);
}

/** Percentage for an activity when the setting is on and a plan matched it. */
export function useActivityPlanPercent(
  activity: ActivitySummary,
): { percent: number; state: ComplianceState } | null {
  const display = useCalendarCardDisplay();
  if (!display.showCompliancePercent || activity.limited) return null;
  const compliance = display.complianceByActivity.get(activity.id);
  if (!compliance || compliance.percent === null) return null;
  return { percent: compliance.percent, state: compliance.state };
}

const PERCENT_TONES: Record<ComplianceState, string> = {
  done: "bg-secondary-container text-on-secondary-container",
  partial: "bg-tertiary-container text-on-tertiary-container",
  missed: "bg-error-container text-on-error-container",
  upcoming: "border border-outline-strong text-muted",
};

/** Small "92% of plan" pill. `short` drops the words for tight cells. */
export function PlanPercentPill({
  percent,
  state,
  short = false,
  className,
}: {
  percent: number;
  state: ComplianceState;
  short?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "tnum inline-flex shrink-0 items-center whitespace-nowrap rounded-md px-1 py-0.5 text-[0.62rem] font-semibold leading-none",
        PERCENT_TONES[state],
        className,
      )}
    >
      {percent}%
      {short ? null : <span className="ml-0.5 font-medium">of plan</span>}
    </span>
  );
}

/** Compact two-column stat grid used by the large activity cards. */
export function ActivityCardStatGrid({
  activity,
  unitSystem,
  max = 8,
  omit,
  className,
}: {
  activity: ActivitySummary;
  unitSystem: UnitSystem;
  max?: number;
  /** Stat labels the card already shows elsewhere. */
  omit?: readonly string[];
  className?: string;
}) {
  const stats: ActivityCardStat[] = getActivityCardStats(activity, unitSystem)
    .filter((stat) => !omit?.includes(stat.label))
    .slice(0, max);
  if (stats.length === 0) return null;
  return (
    <span
      className={cn(
        "tnum mt-1.5 grid grid-cols-2 gap-x-2 gap-y-1 text-[0.64rem] leading-tight",
        className,
      )}
    >
      {stats.map((stat) => (
        <span key={stat.label} className="flex min-w-0 flex-col">
          <span className="truncate text-muted">{stat.label}</span>
          <span className="truncate font-semibold text-on-surface">
            {stat.value}
          </span>
        </span>
      ))}
    </span>
  );
}

export function activityPlanAriaText(plan: { percent: number } | null): string {
  return plan ? `, ${plan.percent} percent of plan` : "";
}
