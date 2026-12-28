"use client";

import { useMemo, useState } from "react";
import { Gauge } from "lucide-react";
import { ChartTooltipCard } from "@/components/fitness/chart-tooltip";
import { StatHelp } from "@/components/ui/stat-help";
import { Reveal } from "@/components/ui/reveal";
import {
  buildIntensityDistribution,
  INTENSITY_EASY_GUIDE_PERCENT,
  type IntensityBandId,
  type IntensityStatus,
} from "@/lib/fitness";
import type { ActivityZoneSet } from "@/lib/intervals/types";
import { formatDurationShort } from "@/lib/units";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<IntensityStatus, string> = {
  easy: "bg-secondary-container text-on-secondary-container",
  balanced: "bg-surface-container text-muted",
  hard: "bg-error-container text-on-error-container",
};

const STATUS_GUIDE: Record<IntensityStatus, string> = {
  easy:
    "Most of your zone time is easy, close to the 80/20 guideline for endurance training. Keep the hard sessions short and specific.",
  balanced:
    "You mix easy and harder work. The common 80/20 guideline suggests about 80% in zones 1–2 and 20% at zone 3 or above, so a few more easy sessions would bring it closer.",
  hard:
    "Less than 55% of your zone time is easy. Add easy sessions in zones 1–2 to balance the hard work and lower injury risk.",
};

/**
 * Intensity mix: share of zone time in easy, moderate, and hard bands, with
 * a hover box on each segment and a plain-language reading of the balance.
 */
export function IntensityMixCard({
  zoneSets,
}: {
  zoneSets: readonly ActivityZoneSet[];
}) {
  const distribution = useMemo(
    () => buildIntensityDistribution(zoneSets),
    [zoneSets],
  );
  const [activeBand, setActiveBand] = useState<IntensityBandId | null>(null);
  if (!distribution) return null;

  const active =
    distribution.bands.find((band) => band.id === activeBand) ?? null;
  const activeCenter = (() => {
    if (!active) return 50;
    let cursor = 0;
    for (const band of distribution.bands) {
      if (band.id === active.id) return cursor + band.percent / 2;
      cursor += band.percent;
    }
    return 50;
  })();

  return (
    <Reveal>
      <section
        aria-labelledby="intensity-mix-heading"
        className="rounded-2xl surface-3d p-4 shadow-panel transition-[border-color] duration-200 hover:border-outline-strong sm:p-6"
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="intensity-mix-heading"
              className="display-title flex items-center gap-2 text-[1.35rem] text-on-surface"
            >
              <Gauge
                aria-hidden="true"
                className="size-5 shrink-0 text-muted"
              />
              Intensity mix
              <StatHelp label="Intensity mix">
                Time in zones 1–2 counts as easy, zone 3 as moderate, and zone
                4 and above as hard. Heart-rate zones are used when present,
                otherwise power zones.
              </StatHelp>
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Share of {distribution.sourceLabel.toLowerCase()} in easy,
              moderate, and hard bands.
            </p>
          </div>
          <span
            className={cn(
              "shrink-0 rounded-full px-2.5 py-1 text-[0.68rem] font-semibold leading-none",
              STATUS_TONE[distribution.status],
            )}
          >
            {distribution.statusLabel}
          </span>
        </div>

        <div className="mt-5">
          <div className="relative">
            <div
              className="flex h-3 w-full overflow-hidden rounded-full bg-surface-container"
              role="img"
              aria-label={`Intensity mix: ${distribution.bands
                .map(
                  (band) =>
                    `${band.label} ${Math.round(band.percent)} percent`,
                )
                .join(", ")}.`}
            >
              {distribution.bands.map((band) =>
                band.percent > 0 ? (
                  <button
                    key={band.id}
                    type="button"
                    aria-label={`${band.label}, ${band.zoneLabel}: ${formatDurationShort(band.seconds)}, ${Math.round(band.percent)} percent`}
                    className="h-full cursor-default border-0 p-0 transition-[filter] duration-150 hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    style={{
                      width: `${band.percent}%`,
                      backgroundColor: band.color,
                    }}
                    onPointerEnter={() => setActiveBand(band.id)}
                    onPointerLeave={() =>
                      setActiveBand((current) =>
                        current === band.id ? null : current,
                      )
                    }
                    onFocus={() => setActiveBand(band.id)}
                    onBlur={() =>
                      setActiveBand((current) =>
                        current === band.id ? null : current,
                      )
                    }
                    onPointerDown={() => setActiveBand(band.id)}
                  />
                ) : null,
              )}
            </div>
            {active ? (
              <div
                className="pointer-events-none absolute top-4 z-20 -translate-x-1/2"
                style={{
                  left: `${Math.min(86, Math.max(14, activeCenter))}%`,
                }}
              >
                <ChartTooltipCard
                  title={`${active.label} · ${active.zoneLabel}`}
                  items={[
                    {
                      key: "time",
                      label: "Time",
                      value: formatDurationShort(active.seconds),
                      color: active.color,
                    },
                    {
                      key: "share",
                      label: "Share",
                      value: `${Math.round(active.percent)}%`,
                    },
                  ]}
                  footer={`Total ${formatDurationShort(distribution.totalSeconds)} in zones`}
                />
              </div>
            ) : null}
          </div>

          <dl className="mt-4 grid grid-cols-3 gap-2.5">
            {distribution.bands.map((band) => (
              <div
                key={band.id}
                className="min-w-0 rounded-xl bg-surface-container/45 px-3 py-2.5"
              >
                <dt className="flex items-center gap-1.5 text-[0.68rem] font-medium text-muted">
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: band.color }}
                  />
                  <span className="truncate">{band.label}</span>
                </dt>
                <dd className="tnum mt-1.5 flex items-baseline gap-1">
                  <span className="display-number text-[1.3rem] leading-none text-on-surface">
                    {Math.round(band.percent)}%
                  </span>
                  <span className="text-[0.68rem] text-muted">
                    {formatDurationShort(band.seconds)}
                  </span>
                </dd>
                <dd className="mt-1 truncate text-[0.65rem] text-muted">
                  {band.zoneLabel}
                </dd>
              </div>
            ))}
          </dl>

          <p className="mt-3 text-xs leading-relaxed text-muted">
            {STATUS_GUIDE[distribution.status]}{" "}
            <span className="tnum font-medium text-on-surface">
              {Math.round(distribution.easyPercent)}%
            </span>{" "}
            easy now ·{" "}
            <span className="tnum">{INTENSITY_EASY_GUIDE_PERCENT}%</span>{" "}
            guideline.
          </p>
          <p className="sr-only">
            Intensity mix from {distribution.sourceLabel.toLowerCase()}:{" "}
            {distribution.bands
              .map(
                (band) =>
                  `${band.label} ${Math.round(band.percent)} percent, ${formatDurationShort(band.seconds)}`,
              )
              .join("; ")}
            . {distribution.statusLabel}.
          </p>
        </div>
      </section>
    </Reveal>
  );
}
