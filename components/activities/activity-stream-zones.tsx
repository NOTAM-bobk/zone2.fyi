"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ChevronRight, Layers } from "lucide-react";
import { useStreamZones } from "@/hooks/use-stream-zones";
import { getSportGroup } from "@/lib/sports";
import type { ActivityStreams } from "@/lib/intervals/types";
import {
  STREAM_ZONE_META,
  STREAM_ZONE_SPORT_LABELS,
  computeZoneTime,
  streamHasValues,
  streamValuesForSet,
  zoneRangeLabel,
  zoneSetMatchesSport,
  type StreamZoneSet,
  type ZoneTimeSummary,
} from "@/lib/stream-zones";
import {
  formatDuration,
  formatDurationShort,
  type UnitSystem,
} from "@/lib/units";
import { cn } from "@/lib/utils";

const ZONE_BG = [
  "zone-bg-1",
  "zone-bg-2",
  "zone-bg-3",
  "zone-bg-4",
  "zone-bg-5",
  "zone-bg-6",
  "zone-bg-7",
] as const;

function zoneColorClass(index: number): string {
  return ZONE_BG[index % ZONE_BG.length]!;
}

function StreamZoneCard({
  set,
  summary,
  unitSystem,
}: {
  set: StreamZoneSet;
  summary: ZoneTimeSummary;
  unitSystem: UnitSystem;
}) {
  const meta = STREAM_ZONE_META[set.stream];
  const segments = summary.buckets.filter((bucket) => bucket.seconds > 0);

  return (
    <section
      aria-label={`${set.name} time in zones`}
      className="rounded-2xl border border-outline bg-surface-muted/50 p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h3 className="break-words text-sm font-semibold text-on-surface">
            {set.name}
          </h3>
          <p className="mt-0.5 text-xs text-muted">
            {meta.label} · {STREAM_ZONE_SPORT_LABELS[set.sport]}
          </p>
        </div>
        <p className="tnum text-xs text-muted">
          Total{" "}
          <span className="font-semibold text-on-surface">
            {formatDuration(summary.totalSeconds)}
          </span>
        </p>
      </div>

      <div
        aria-hidden="true"
        className="mt-4 flex h-2.5 w-full overflow-hidden rounded-full bg-surface-container"
      >
        {segments.map((bucket) => (
          <span
            key={bucket.index}
            className={cn("h-full", zoneColorClass(bucket.index))}
            style={{ width: `${bucket.percent}%` }}
          />
        ))}
      </div>

      <ul className="mt-3.5 space-y-2.5">
        {summary.buckets.map((bucket) => {
          const range = zoneRangeLabel(set, bucket.index, unitSystem);
          return (
            <li
              key={bucket.index}
              className={cn(
                "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5",
                bucket.seconds === 0 && "opacity-55",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    zoneColorClass(bucket.index),
                  )}
                />
                <span className="truncate text-xs font-medium text-on-surface">
                  {bucket.name}
                </span>
                <span className="tnum truncate text-xs text-muted">{range}</span>
              </span>
              <span className="text-right">
                <span className="tnum block text-xs font-semibold text-on-surface">
                  {formatDurationShort(bucket.seconds)}
                </span>
                <span className="tnum block text-[0.68rem] text-muted">
                  {Math.round(bucket.percent)}%
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Time in custom stream zones on an activity page. Shows every saved zone set
 * whose sport matches the activity and whose stream has recorded samples. When
 * no zone sets exist yet, a short card points to Tools → Stream zones.
 */
export function ActivityStreamZones({
  streams,
  type,
  unitSystem = "metric",
  className,
}: {
  streams: ActivityStreams;
  type: string | null;
  unitSystem?: UnitSystem;
  className?: string;
}) {
  const { sets, loaded } = useStreamZones();
  const sport = getSportGroup(type);

  const active = useMemo(() => {
    if (!loaded) return [];
    const result: Array<{ set: StreamZoneSet; summary: ZoneTimeSummary }> = [];
    for (const set of sets) {
      if (!zoneSetMatchesSport(set, sport)) continue;
      const values = streamValuesForSet(streams, set.stream);
      if (!streamHasValues(values)) continue;
      const summary = computeZoneTime(values, streams.time, set);
      if (!(summary.totalSeconds > 0)) continue;
      result.push({ set, summary });
    }
    return result;
  }, [loaded, sets, sport, streams]);

  if (!loaded) return null;

  if (sets.length === 0) {
    return (
      <aside
        aria-label="Stream zones"
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-outline bg-surface-muted/40 px-4 py-3.5",
          className,
        )}
      >
        <div className="flex min-w-0 items-start gap-3">
          <span
            aria-hidden="true"
            className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-surface-container text-muted"
          >
            <Layers className="size-4" strokeWidth={1.8} />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-on-surface">
              Stream zones
            </p>
            <p className="mt-0.5 max-w-xl text-xs leading-relaxed text-muted">
              Create zones for any recorded or derived stream, such as
              gradient, climb rate, cadence, pace, or stride length, in Tools.
              Then time in zones shows on your activities here.
            </p>
          </div>
        </div>
        <Link
          href="/tools"
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-input bg-background px-3 text-xs font-medium text-on-surface shadow-xs transition-colors duration-150 hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Open Tools
          <ChevronRight aria-hidden="true" className="size-3.5" strokeWidth={1.9} />
        </Link>
      </aside>
    );
  }

  if (active.length === 0) return null;

  return (
    <div className={cn("grid gap-4 md:grid-cols-2", className)}>
      {active.map(({ set, summary }) => (
        <StreamZoneCard
          key={set.id}
          set={set}
          summary={summary}
          unitSystem={unitSystem}
        />
      ))}
    </div>
  );
}
