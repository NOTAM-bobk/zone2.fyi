"use client";

import Link from "next/link";
import { BellRing, ChevronRight, TriangleAlert } from "lucide-react";
import { GearKindIcon } from "@/components/ui/gear-mark";
import { useGear, useRecentGearActivities } from "@/hooks/use-gear";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { computeGearStats, formatGearDistance } from "@/lib/gear";

/**
 * Settings → Gear: a short status of the gear tracker with a link to the full
 * gear page. Gear lives in this browser, like the tracker under Tools.
 */
export function GearSettingsSection({ readOnly = false }: { readOnly?: boolean }) {
  const { state } = useGear(readOnly);
  const unitSystem = useUnitSystem();
  const todayKey = useTodayKey();
  const hasGear = state.gear.length > 0;
  const { activities } = useRecentGearActivities(hasGear);
  const stats = hasGear
    ? computeGearStats(state.gear, state.assignments, activities, {
        today: todayKey,
        defaults: state.defaults,
      })
    : {};
  const active = state.gear.filter((item) => !item.retired);
  const retiredCount = state.gear.length - active.length;
  const alerts = active.filter((item) => stats[item.id]?.status === "alert");
  const near = active.filter((item) => stats[item.id]?.status === "near");

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-outline bg-surface px-4 py-4 shadow-panel sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-on-surface">
              Shoe and gear mileage
            </h3>
            <p className="mt-1 max-w-md text-sm leading-relaxed text-muted">
              Track shoes, bikes, and other gear. Set a default shoe per sport,
              change gear on any activity, and get a warning before a shoe
              wears out.
            </p>
            <p className="mt-1 text-xs text-muted">
              {hasGear
                ? `${active.length} active${
                    retiredCount > 0 ? `, ${retiredCount} retired` : ""
                  }`
                : "No gear tracked yet."}
            </p>
          </div>
          <Link
            href="/gear"
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-input bg-background px-3 text-[0.8125rem] font-medium text-on-surface shadow-xs transition-colors duration-150 hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {hasGear ? "Open gear" : "Add gear"}
            <ChevronRight aria-hidden="true" className="size-3.5" />
          </Link>
        </div>

        {hasGear ? (
          <ul className="mt-4 space-y-2 border-t border-outline pt-3">
            {active.map((item) => {
              const stat = stats[item.id];
              if (!stat) return null;
              return (
                <li
                  key={item.id}
                  className="flex min-w-0 items-center gap-2 text-sm"
                >
                  <GearKindIcon kind={item.kind} className="size-4 text-muted" />
                  <span className="min-w-0 flex-1 break-words font-medium text-on-surface">
                    {item.name}
                  </span>
                  <span className="tnum shrink-0 text-xs text-muted">
                    {formatGearDistance(stat.totalMeters, unitSystem)} of{" "}
                    {formatGearDistance(item.alertMeters, unitSystem)}
                  </span>
                  {stat.status === "alert" ? (
                    <TriangleAlert
                      aria-label="Time to replace"
                      className="size-4 shrink-0 text-error"
                      strokeWidth={1.9}
                    />
                  ) : stat.status === "near" ? (
                    <BellRing
                      aria-label="Near lifespan"
                      className="size-4 shrink-0 text-primary"
                      strokeWidth={1.9}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}

        {alerts.length > 0 || near.length > 0 ? (
          <p className="mt-3 text-xs leading-relaxed text-muted">
            {alerts.length > 0
              ? `${alerts.map((item) => item.name).join(", ")} ${
                  alerts.length === 1 ? "has" : "have"
                } reached the lifespan.`
              : ""}
            {alerts.length > 0 && near.length > 0 ? " " : ""}
            {near.length > 0
              ? `${near.map((item) => item.name).join(", ")} ${
                  near.length === 1 ? "is" : "are"
                } close to the lifespan.`
              : ""}
          </p>
        ) : null}
      </div>

      <p className="px-1 text-xs leading-relaxed text-muted">
        Gear and activity choices stay in this browser. The same tracker is
        under Tools → Gear.
      </p>
    </div>
  );
}
