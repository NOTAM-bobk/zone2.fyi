"use client";

import { Archive, ArchiveRestore, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDayShort } from "@/lib/calendar-format";
import {
  GEAR_STATUS_LABEL,
  GEAR_STATUS_PILL,
  GearKindIcon,
  GearProgressBar,
} from "@/components/ui/gear-mark";
import {
  describeGearAuto,
  formatGearDistance,
  type Gear,
  type GearStat,
} from "@/lib/gear";
import type { UnitSystem } from "@/lib/units";
import { cn } from "@/lib/utils";

/** One gear card in the tracker: mileage, lifespan status, details, actions. */
export function GearCard({
  item,
  stat,
  confirming,
  unitSystem,
  readOnly = false,
  onEdit,
  onAskDelete,
  onCancelDelete,
  onDelete,
  onToggleRetired,
}: {
  item: Gear;
  stat: GearStat;
  confirming: boolean;
  unitSystem: UnitSystem;
  readOnly?: boolean;
  onEdit: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
  onToggleRetired: () => void;
}) {
  const percent = Math.min(100, Math.max(0, Math.round(stat.progress * 100)));
  const retired = stat.status === "retired";

  return (
    <article
      className={cn(
        "rounded-2xl surface-3d p-4 shadow-panel sm:p-5",
        retired && "opacity-80",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-container text-muted">
            <GearKindIcon kind={item.kind} />
          </span>
          <div className="min-w-0">
            <h4 className="break-words text-[0.95rem] font-semibold text-on-surface">
              {item.name}
            </h4>
            {item.brand ? (
              <p className="mt-0.5 break-words text-xs text-muted">
                {item.brand}
              </p>
            ) : null}
          </div>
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

      <div className="mt-4 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <p className="display-number tnum text-[1.7rem] leading-none text-on-surface">
          {formatGearDistance(stat.totalMeters, unitSystem)}
        </p>
        <p className="tnum text-xs text-muted">
          of {formatGearDistance(item.alertMeters, unitSystem)} lifespan
        </p>
      </div>

      <GearProgressBar
        name={item.name}
        percent={percent}
        status={stat.status}
        className="mt-2.5 h-2"
      />
      <p className="tnum mt-1.5 text-xs text-muted">
        {retired
          ? "Retired. It no longer takes new activities."
          : stat.remainingMeters > 0
            ? `${formatGearDistance(stat.remainingMeters, unitSystem)} left before replacement`
            : `Over the lifespan by ${formatGearDistance(Math.abs(stat.remainingMeters), unitSystem)}`}
      </p>

      <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-outline/70 pt-3 text-xs">
        <div className="min-w-0">
          <dt className="text-muted">Activities counted</dt>
          <dd className="tnum mt-0.5 font-medium text-on-surface">
            {stat.activityCount}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted">Started at</dt>
          <dd className="tnum mt-0.5 font-medium text-on-surface">
            {formatGearDistance(item.startingMeters, unitSystem)}
          </dd>
        </div>
        {item.purchasedOn ? (
          <div className="col-span-2 min-w-0">
            <dt className="text-muted">Bought</dt>
            <dd className="tnum mt-0.5 font-medium text-on-surface">
              {formatDayShort(item.purchasedOn, true)}
            </dd>
          </div>
        ) : null}
      </dl>
      <p className="mt-2 text-xs leading-relaxed text-muted">
        {describeGearAuto(item, unitSystem)}
      </p>

      {!readOnly ? (
        <div className="mt-4 flex flex-wrap items-center gap-1.5">
          {confirming ? (
            <>
              <Button variant="danger" size="sm" onClick={onDelete}>
                Delete gear
              </Button>
              <Button variant="ghost" size="sm" onClick={onCancelDelete}>
                Keep
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" size="sm" onClick={onEdit}>
                <Pencil
                  aria-hidden="true"
                  className="size-3.5"
                  strokeWidth={1.8}
                />
                Edit
              </Button>
              <Button variant="ghost" size="sm" onClick={onToggleRetired}>
                {retired ? (
                  <ArchiveRestore
                    aria-hidden="true"
                    className="size-3.5"
                    strokeWidth={1.8}
                  />
                ) : (
                  <Archive
                    aria-hidden="true"
                    className="size-3.5"
                    strokeWidth={1.8}
                  />
                )}
                {retired ? "Bring back" : "Retire"}
              </Button>
              <Button variant="ghost" size="sm" onClick={onAskDelete}>
                <Trash2
                  aria-hidden="true"
                  className="size-3.5"
                  strokeWidth={1.8}
                />
                Delete
              </Button>
            </>
          )}
        </div>
      ) : null}
    </article>
  );
}
