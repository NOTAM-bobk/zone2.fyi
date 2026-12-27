"use client";

import { useMemo } from "react";
import { Mountain } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatHelp } from "@/components/ui/stat-help";
import {
  analyzeClimbs,
  climbCategoryLabel,
  climbScoreBand,
} from "@/lib/climb-score";
import type { ActivityStreams } from "@/lib/intervals/types";
import {
  formatDistanceShort,
  formatDuration,
  formatElevation,
  type UnitSystem,
} from "@/lib/units";
import { cn } from "@/lib/utils";

export type ClimbSelection = {
  index: number;
  startIndex: number;
  endIndex: number;
};

const CATEGORY_TONE: Record<string, string> = {
  HC: "bg-[var(--zone-6)]/15 text-[var(--zone-6)]",
  "1": "bg-[var(--zone-5)]/15 text-[var(--zone-5)]",
  "2": "bg-[var(--zone-5)]/12 text-[var(--zone-5)]",
  "3": "bg-[var(--zone-4)]/18 text-[var(--zone-4)]",
  "4": "bg-[var(--zone-3)]/18 text-[var(--zone-3)]",
  "5": "bg-[var(--zone-2)]/18 text-[var(--zone-2)]",
};

/**
 * Climb score card for the activity Analysis tab. Climbs are detected from
 * the elevation stream (RDP), scored with FIETS and the Runalyze climb score,
 * and every row can highlight that climb on the charts and the route map.
 */
export function ActivityClimbs({
  streams,
  unitSystem,
  selectedIndex,
  onSelectClimb,
  onClearHighlight,
}: {
  streams: ActivityStreams | null | undefined;
  unitSystem: UnitSystem;
  selectedIndex: number | null;
  onSelectClimb: (selection: ClimbSelection) => void;
  onClearHighlight?: () => void;
}) {
  const analysis = useMemo(() => analyzeClimbs(streams), [streams]);
  const climbs = useMemo(
    () => (analysis ? analysis.climbs.filter((climb) => climb.countsForScore) : []),
    [analysis],
  );

  if (!analysis) return null;

  const band = climbScoreBand(analysis.score);
  const hardestLabel = climbCategoryLabel(analysis.maxCategory);
  const hillyPercent = Math.min(100, Math.max(0, analysis.hillyPercent));

  return (
    <section
      aria-labelledby="climbs-heading"
      className="scroll-mt-24 rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-container text-on-primary-container"
            >
              <Mountain className="size-4" strokeWidth={1.75} />
            </span>
            <h2
              id="climbs-heading"
              className="display-title scroll-mt-24 text-[1.35rem] text-on-surface"
            >
              Climb score
            </h2>
            <StatHelp label="Climb score">
              Climbs come from the elevation profile: uphill stretches of at
              least 2% average gradient and over 100 m. Each climb gets a FIETS
              index from its gain and distance. The 0–10 score combines those
              FIETS values and how much of the route is flat, so short steep
              climbs score higher than long shallow ones.
            </StatHelp>
          </div>
          <p className="mt-1 text-xs text-muted">
            Detected from your elevation profile and scored with the FIETS
            index.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {selectedIndex !== null && onClearHighlight ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClearHighlight}
            >
              Clear highlight
            </Button>
          ) : null}
          <div className="text-right">
            <p className="tnum display-number text-[2rem] leading-none text-on-surface">
              {analysis.score.toFixed(1)}
              <span className="ml-1 text-sm font-medium text-muted">/ 10</span>
            </p>
            <p className="mt-1 text-[0.68rem] font-medium text-muted">{band.label}</p>
          </div>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] lg:items-center">
        <div>
          <div className="flex items-center justify-between text-xs text-muted">
            <span className="tnum">Hilly {Math.round(hillyPercent)}%</span>
            <span className="tnum">
              Flat {Math.round(100 - hillyPercent)}%
            </span>
          </div>
          <div
            role="img"
            aria-label={`${Math.round(hillyPercent)}% of the route is hilly, ${Math.round(100 - hillyPercent)}% is flat.`}
            className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-surface-container"
          >
            <span
              className="block h-full bg-[var(--zone-5)]"
              style={{ width: `${hillyPercent}%` }}
            />
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div>
            <dt className="text-xs font-medium text-muted">Climbs</dt>
            <dd className="tnum mt-0.5 text-sm font-semibold text-on-surface">
              {climbs.length}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted">Climbed</dt>
            <dd className="tnum mt-0.5 text-sm font-semibold text-on-surface">
              {formatElevation(analysis.climbElevationGainMeters, unitSystem)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted">Climb distance</dt>
            <dd className="tnum mt-0.5 text-sm font-semibold text-on-surface">
              {formatDistanceShort(analysis.climbDistanceMeters, unitSystem)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted">Hardest</dt>
            <dd className="tnum mt-0.5 text-sm font-semibold text-on-surface">
              {hardestLabel ?? "None"}
            </dd>
          </div>
        </dl>
      </div>

      {climbs.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-outline-strong bg-surface px-4 py-3 text-sm text-muted">
          No climbs over 2% gradient and 100 m on this route.
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-2xl border border-outline">
          <table className="w-full min-w-[640px] border-collapse text-left text-sm">
            <caption className="sr-only">
              Climbs. Select a row to highlight it on the charts and map.
            </caption>
            <thead>
              <tr className="bg-surface-container/60 text-xs font-medium text-muted">
                <th scope="col" className="w-12 px-4 py-3">
                  #
                </th>
                <th scope="col" className="px-3 py-3">
                  Climb
                </th>
                <th scope="col" className="px-3 py-3 text-right">
                  Length
                </th>
                <th scope="col" className="px-3 py-3 text-right">
                  Gain
                </th>
                <th scope="col" className="px-3 py-3 text-right">
                  Avg grade
                </th>
                <th scope="col" className="px-3 py-3 text-right">
                  Max grade
                </th>
                <th scope="col" className="px-3 py-3 text-right">
                  FIETS
                </th>
                <th scope="col" className="px-3 py-3 pr-4 text-right">
                  Time
                </th>
              </tr>
            </thead>
            <tbody>
              {climbs.map((climb, index) => {
                const selected = selectedIndex === index;
                const categoryId = climb.category;
                const category = climbCategoryLabel(categoryId);
                return (
                  <tr
                    key={`${climb.startIndex}-${climb.endIndex}-${index}`}
                    onClick={() =>
                      onSelectClimb({
                        index,
                        startIndex: climb.startIndex,
                        endIndex: climb.endIndex,
                      })
                    }
                    className={cn(
                      "border-t border-outline transition-colors",
                      selected
                        ? "bg-primary-container/45"
                        : "cursor-pointer hover:bg-surface-muted/45",
                    )}
                  >
                    <td className="tnum px-4 py-3 align-middle text-muted">
                      {index + 1}
                    </td>
                    <th scope="row" className="px-3 py-3 align-middle font-normal">
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelectClimb({
                            index,
                            startIndex: climb.startIndex,
                            endIndex: climb.endIndex,
                          });
                        }}
                        className="flex flex-wrap items-center gap-2 rounded-sm text-left font-medium text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        <span>Climb {index + 1}</span>
                        {category ? (
                          <span
                            className={cn(
                              "inline-flex shrink-0 rounded-full px-2 py-0.5 text-[0.65rem] font-medium leading-none",
                              (categoryId ? CATEGORY_TONE[categoryId] : null) ??
                                "bg-surface-container text-muted",
                            )}
                          >
                            {category}
                          </span>
                        ) : null}
                      </button>
                      <span className="tnum mt-0.5 block text-xs text-muted">
                        Starts at{" "}
                        {formatDistanceShort(climb.startDistanceMeters, unitSystem)}
                      </span>
                    </th>
                    <td className="tnum px-3 py-3 text-right align-middle text-on-surface">
                      {formatDistanceShort(climb.distanceMeters, unitSystem)}
                    </td>
                    <td className="tnum px-3 py-3 text-right align-middle text-on-surface">
                      {formatElevation(climb.elevationGainMeters, unitSystem)}
                    </td>
                    <td className="tnum px-3 py-3 text-right align-middle text-on-surface">
                      {climb.averageGradientPercent.toFixed(1)}%
                    </td>
                    <td className="tnum px-3 py-3 text-right align-middle text-on-surface">
                      {climb.maxGradientPercent.toFixed(1)}%
                    </td>
                    <td className="tnum px-3 py-3 text-right align-middle text-on-surface">
                      {climb.fiets.toFixed(1)}
                    </td>
                    <td className="tnum px-3 py-3 pr-4 text-right align-middle text-on-surface">
                      {climb.durationSeconds === null
                        ? "—"
                        : formatDuration(climb.durationSeconds)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
