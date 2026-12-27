"use client";

import { StatHelp } from "@/components/ui/stat-help";
import type { MarathonShape, Vo2maxShape } from "@/lib/prognosis";
import { formatDistanceShort, type UnitSystem } from "@/lib/units";
import { formatVo2 } from "./prognosis-format";

export function PrognosisStats({
  currentVo2,
  shape,
  marathonShape,
  unitSystem,
}: {
  currentVo2: number;
  shape: Vo2maxShape;
  marathonShape: MarathonShape;
  unitSystem: UnitSystem;
}) {
  const change = shape.change;
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <div className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel">
        <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
          Effective VO2max
          <StatHelp label="Effective VO2max">
            Estimated from your pace and average heart rate on each run, using
            the Daniels–Gilbert oxygen-cost model. The headline value is the
            average of your last 30 days.
          </StatHelp>
        </dt>
        <dd className="display-number tnum mt-2 text-[1.75rem] leading-none text-on-surface">
          {formatVo2(currentVo2)}
        </dd>
        <dd className="tnum mt-2 text-xs font-medium text-muted">
          {change === null
            ? "No previous 30-day window"
            : `${change >= 0 ? "+" : ""}${change.toFixed(1)} vs previous 30 days`}
        </dd>
      </div>
      <div className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel">
        <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
          Best estimate
          <StatHelp label="Best estimate">
            The highest effective VO2max from any single run in the loaded
            window. Short races and hard efforts usually sit at the top.
          </StatHelp>
        </dt>
        <dd className="display-number tnum mt-2 text-[1.75rem] leading-none text-on-surface">
          {formatVo2(shape.best)}
        </dd>
        <dd className="mt-2 text-xs font-medium text-muted">
          ml/kg/min · top run
        </dd>
      </div>
      <div className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel">
        <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
          Marathon shape
          <StatHelp label="Marathon shape">
            Combines your weekly running volume over the last 70 to 182 days
            and your recent long runs. 100% means you have the base behind your
            current VO2max.
          </StatHelp>
        </dt>
        <dd className="display-number tnum mt-2 text-[1.75rem] leading-none text-on-surface">
          {marathonShape.percent}%
        </dd>
        <dd className="mt-2 text-xs font-medium text-muted">
          {formatDistanceShort(marathonShape.weeklyAvgKm * 1_000, unitSystem)}{" "}
          per week
        </dd>
      </div>
      <div className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel">
        <dt className="text-xs font-medium text-muted">Runs in last 30 days</dt>
        <dd className="display-number tnum mt-2 text-[1.75rem] leading-none text-on-surface">
          {shape.last30Count}
        </dd>
        <dd className="mt-2 text-xs font-medium text-muted">
          {marathonShape.runsInWindow} in the shape window
        </dd>
      </div>
    </dl>
  );
}

export function PrognosisMarathonCard({
  marathonShape,
  unitSystem,
}: {
  marathonShape: MarathonShape;
  unitSystem: UnitSystem;
}) {
  const shapeBar = Math.min(100, Math.max(0, marathonShape.percent));
  const weeklyShare = Math.round(marathonShape.weeklyScore * 100);
  const longShare = Math.round(marathonShape.longRunScore * 100);
  return (
    <section
      aria-labelledby="prognosis-marathon-heading"
      className="min-w-0 rounded-2xl border border-outline bg-surface-muted/40 p-4 lg:col-span-2"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3
          id="prognosis-marathon-heading"
          className="text-sm font-semibold text-on-surface"
        >
          Marathon shape
        </h3>
        <span className="tnum text-xs font-medium text-muted">
          {marathonShape.percent}%
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Marathon shape"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={shapeBar}
        className="mt-3 h-2 w-full overflow-hidden rounded-full bg-surface-container"
      >
        <div
          className="h-full rounded-full bg-[var(--chart-ctl)]"
          style={{ width: `${shapeBar}%` }}
        />
      </div>
      <p className="mt-3 text-sm leading-relaxed text-muted">
        {marathonShape.percent < 100
          ? `You have built ${marathonShape.percent}% of the volume and long-run base behind your VO2max.`
          : "Your marathon base matches the fitness behind your VO2max."}
      </p>
      <dl className="mt-4 space-y-3 border-t border-outline pt-4 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted">Weekly average</dt>
          <dd className="tnum text-right font-semibold text-on-surface">
            {formatDistanceShort(marathonShape.weeklyAvgKm * 1_000, unitSystem)}
            <span className="font-normal text-muted">
              {" "}
              /{" "}
              {formatDistanceShort(
                marathonShape.weeklyTargetKm * 1_000,
                unitSystem,
              )}
            </span>
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted">Long-run target</dt>
          <dd className="tnum text-right font-semibold text-on-surface">
            {formatDistanceShort(
              marathonShape.longRunTargetKm * 1_000,
              unitSystem,
            )}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted">Volume score</dt>
          <dd className="tnum text-right font-semibold text-on-surface">
            {weeklyShare}%
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted">Long-run score</dt>
          <dd className="tnum text-right font-semibold text-on-surface">
            {longShare}%
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-[0.68rem] leading-relaxed text-muted">
        67% volume over the past {marathonShape.weeklyWindowDays} days and 33%
        long runs over {marathonShape.longRunWindowDays} days.
      </p>
    </section>
  );
}
