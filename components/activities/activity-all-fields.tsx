"use client";

import {
  CloudSun,
  Flame,
  Footprints,
  Gauge,
  HeartPulse,
  TrendingUp,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { DetailStat, DetailStatGroup } from "@/lib/activity-detail";

const GROUP_ICONS: Record<DetailStatGroup["id"], LucideIcon> = {
  overview: Gauge,
  effort: Flame,
  heartRate: HeartPulse,
  power: Zap,
  form: Footprints,
  environment: CloudSun,
  load: TrendingUp,
};

// The header reads like a data sheet, so the first group gets a more
// specific name than "Overview".
const GROUP_TITLES: Partial<Record<DetailStatGroup["id"], string>> = {
  overview: "Time & distance",
};

/**
 * Every summary field of an activity, grouped in compact label / value
 * columns. Lives inside the activity header under "All fields". Rows with a
 * graph target are real buttons that open the matching chart.
 */
export function ActivityAllFields({
  groups,
  id,
  onSelectStat,
  isStatGraphable,
}: {
  groups: readonly DetailStatGroup[];
  id: string;
  onSelectStat?: (stat: DetailStat, trigger: HTMLElement) => void;
  isStatGraphable?: (stat: DetailStat) => boolean;
}) {
  if (groups.length === 0) {
    return (
      <p id={id} className="text-sm text-muted">
        No other fields were recorded for this activity.
      </p>
    );
  }
  return (
    <div
      id={id}
      className="grid gap-x-10 gap-y-7 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4"
    >
      {groups.map((group) => {
        const Icon = GROUP_ICONS[group.id];
        const title = GROUP_TITLES[group.id] ?? group.title;
        return (
          <section
            key={group.id}
            aria-labelledby={`field-group-${group.id}`}
            className="min-w-0"
          >
            <h3
              id={`field-group-${group.id}`}
              className="flex items-center gap-2 text-sm font-semibold text-on-surface"
            >
              <Icon aria-hidden="true" className="size-4 shrink-0 text-muted" />
              {title}
            </h3>
            <div className="mt-2.5 space-y-0.5">
              {group.items.map((item) => {
                const interactive = Boolean(
                  item.graph &&
                    onSelectStat &&
                    (!isStatGraphable || isStatGraphable(item)),
                );
                const content = (
                  <>
                    <span className="min-w-0 truncate text-left text-muted">
                      {item.label}
                    </span>
                    <span className="flex shrink-0 items-baseline gap-2 text-right">
                      <span className="tnum font-medium text-on-surface">
                        {item.value}
                      </span>
                      {item.hint ? (
                        <span className="hidden max-w-40 truncate text-xs text-muted sm:inline">
                          {item.hint}
                        </span>
                      ) : null}
                    </span>
                  </>
                );
                if (!interactive) {
                  return (
                    <div
                      key={item.label}
                      className="flex min-w-0 items-baseline justify-between gap-4 px-2 py-1 text-[0.8125rem]"
                    >
                      {content}
                    </div>
                  );
                }
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={(event) =>
                      onSelectStat?.(item, event.currentTarget)
                    }
                    title={`Open ${item.label} graph`}
                    className="group flex min-h-11 w-full min-w-0 cursor-pointer items-baseline justify-between gap-4 rounded-lg px-2 py-2 text-left text-[0.8125rem] transition-colors duration-150 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-0 sm:py-1"
                  >
                    {content}
                    <span className="sr-only">Open {item.label} graph</span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
