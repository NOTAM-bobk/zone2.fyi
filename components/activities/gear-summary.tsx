"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import {
  GEAR_STATUS_LABEL,
  GEAR_STATUS_PILL,
  GearKindIcon,
  GearProgressBar,
} from "@/components/ui/gear-mark";
import { useGear, useRecentGearActivities } from "@/hooks/use-gear";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import {
  computeGearPeriodTotals,
  computeGearStats,
  formatGearDistance,
} from "@/lib/gear";
import { cn } from "@/lib/utils";

/**
 * Compact gear summary on the Activities page: distance this week and this
 * month per active shoe or bike, with a progress bar to its lifespan.
 */
export function GearSummary({ demo = false }: { demo?: boolean }) {
  const { state } = useGear(demo);
  const unitSystem = useUnitSystem();
  const todayKey = useTodayKey();
  const active = state.gear.filter((item) => !item.retired);
  const { activities } = useRecentGearActivities(active.length > 0 && !demo);
  // Demo activities come from the same year range as the demo gear.
  const demoActivitiesQuery = useRecentGearActivities(active.length > 0 && demo);
  const list = demo ? demoActivitiesQuery.activities : activities;

  if (active.length === 0) return null;

  const stats = computeGearStats(state.gear, state.assignments, list, {
    today: todayKey,
    defaults: state.defaults,
  });
  const totals = computeGearPeriodTotals(state.gear, state.assignments, list, {
    today: todayKey,
    defaults: state.defaults,
  });

  return (
    <section
      aria-labelledby="activities-gear-heading"
      className="rounded-2xl surface-3d p-4 shadow-panel sm:p-5"
    >
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h2
            id="activities-gear-heading"
            className="text-sm font-semibold text-on-surface"
          >
            Gear mileage
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            Distance this week and this month per item.
          </p>
        </div>
        <Link
          href="/gear"
          className="inline-flex items-center gap-1 rounded-md text-xs font-medium text-secondary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Manage gear
          <ChevronRight aria-hidden="true" className="size-3.5" />
        </Link>
      </div>

      <ul className="mt-3 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
        {active.map((item) => {
          const stat = stats[item.id];
          const period = totals[item.id];
          if (!stat) return null;
          const percent = Math.min(
            100,
            Math.max(0, Math.round(stat.progress * 100)),
          );
          return (
            <li
              key={item.id}
              className="min-w-0 rounded-xl border border-outline bg-surface-muted/30 p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <GearKindIcon
                    kind={item.kind}
                    className="size-4 text-muted"
                  />
                  <span className="min-w-0 break-words text-sm font-semibold text-on-surface">
                    {item.name}
                  </span>
                </div>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-[0.6875rem] font-medium",
                    GEAR_STATUS_PILL[stat.status],
                  )}
                >
                  {GEAR_STATUS_LABEL[stat.status]}
                </span>
              </div>
              <p className="tnum mt-2 text-xs text-muted">
                {formatGearDistance(stat.totalMeters, unitSystem)} of{" "}
                {formatGearDistance(item.alertMeters, unitSystem)}
              </p>
              <GearProgressBar
                name={item.name}
                percent={percent}
                status={stat.status}
                className="mt-1.5"
              />
              <dl className="tnum mt-2 grid grid-cols-2 gap-2 text-xs">
                <div className="min-w-0">
                  <dt className="text-muted">This week</dt>
                  <dd className="mt-0.5 font-medium text-on-surface">
                    {formatGearDistance(period?.weekMeters ?? 0, unitSystem)}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-muted">This month</dt>
                  <dd className="mt-0.5 font-medium text-on-surface">
                    {formatGearDistance(period?.monthMeters ?? 0, unitSystem)}
                  </dd>
                </div>
              </dl>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
