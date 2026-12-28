"use client";

import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BarChart3 } from "lucide-react";
import { ChartTooltipCard } from "@/components/fitness/chart-tooltip";
import { Button } from "@/components/ui/button";
import {
  availableScatterPairs,
  buildChannelDistributions,
  buildPeakRows,
  buildRawGrid,
  buildScatterSeries,
  type ChannelDistributionBin,
  type ScatterPair,
  type ScatterPoint,
} from "@/lib/activity-channels";
import type { ActivityStreams } from "@/lib/intervals/types";
import type { SportGroupId } from "@/lib/sports";
import {
  formatDuration,
  type UnitSystem,
} from "@/lib/units";

const DIST_COLOR: Record<string, string> = {
  power: "var(--chart-power)",
  heartrate: "var(--chart-hr)",
  speed: "var(--chart-pace)",
  cadence: "var(--chart-cadence)",
};

function DistributionTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: ChannelDistributionBin }>;
}) {
  const bin = active ? payload?.[0]?.payload : undefined;
  if (!bin) return null;
  return (
    <ChartTooltipCard
      title={bin.label}
      subtitle="Time in this band"
      items={[
        {
          key: "time",
          label: "Time",
          value: formatDuration(bin.seconds),
        },
        {
          key: "percent",
          label: "Share",
          value: `${bin.percent.toFixed(1)}%`,
        },
      ]}
    />
  );
}

function ScatterTooltip({
  active,
  payload,
  series,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: ScatterPoint }>;
  series: { xLabel: string; yLabel: string; xUnit: string; yUnit: string };
}) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <ChartTooltipCard
      title="Sample"
      items={[
        {
          key: "x",
          label: series.xLabel,
          value: `${point.x}${series.xUnit ? ` ${series.xUnit}` : ""}`,
        },
        {
          key: "y",
          label: series.yLabel,
          value: `${point.y}${series.yUnit ? ` ${series.yUnit}` : ""}`,
        },
      ]}
    />
  );
}

/**
 * Classic activity analysis: channel distributions, peak effort tables,
 * scatter graphs, and the raw data grid. Sections without data stay hidden.
 */
export function ActivityClassicCharts({
  streams,
  group,
  unitSystem,
  weightKg = null,
}: {
  streams: ActivityStreams;
  group: SportGroupId;
  unitSystem: UnitSystem;
  weightKg?: number | null;
}) {
  const distributions = useMemo(
    () => buildChannelDistributions(streams, group, unitSystem),
    [group, streams, unitSystem],
  );
  const peakRows = useMemo(
    () => buildPeakRows(streams, group, unitSystem, weightKg),
    [group, streams, unitSystem, weightKg],
  );
  const peakGroups = useMemo(() => {
    const groups: { group: string; rows: typeof peakRows }[] = [];
    for (const row of peakRows) {
      const found = groups.find((entry) => entry.group === row.group);
      if (found) found.rows.push(row);
      else groups.push({ group: row.group, rows: [row] });
    }
    return groups;
  }, [peakRows]);

  const scatterPairs = useMemo(
    () => availableScatterPairs(streams, group),
    [group, streams],
  );
  const [pairId, setPairId] = useState<string | null>(null);
  const activePair: ScatterPair | null =
    scatterPairs.find((pair) => pair.id === pairId) ??
    scatterPairs[0] ??
    null;
  const scatter = useMemo(
    () =>
      activePair
        ? buildScatterSeries(streams, activePair, group, unitSystem)
        : null,
    [activePair, group, streams, unitSystem],
  );
  const reverseX = Boolean(
    activePair?.x === "speed" &&
      (group === "run" || group === "walk" || group === "swim"),
  );

  const [rowLimit, setRowLimit] = useState(60);
  const grid = useMemo(
    () => buildRawGrid(streams, group, unitSystem, 0, rowLimit),
    [group, rowLimit, streams, unitSystem],
  );
  const remaining = grid.total - grid.rows.length;

  const hasAnything =
    distributions.length > 0 ||
    peakRows.length > 0 ||
    scatterPairs.length > 0 ||
    grid.total > 0;
  if (!hasAnything) return null;

  return (
    <section
      aria-labelledby="classic-charts-heading"
      className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel sm:p-8"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-container text-muted">
          <BarChart3 aria-hidden="true" className="size-5" strokeWidth={1.8} />
        </span>
        <div className="min-w-0">
          <h2
            id="classic-charts-heading"
            className="display-title text-[1.35rem] leading-tight text-on-surface"
          >
            Classic charts
          </h2>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">
            Distributions, peak efforts, scatter graphs, and the raw sample
            grid for every recorded channel.
          </p>
        </div>
      </div>

      {distributions.length > 0 ? (
        <div className="mt-6 min-w-0">
          <h3 className="text-sm font-semibold text-on-surface">Distributions</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            Time spent in each band. Narrow bars mean most of the session sat
            in a few bands.
          </p>
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            {distributions.map((distribution) => (
              <figure
                key={distribution.id}
                className="min-w-0 rounded-xl border border-outline bg-surface-muted/30 p-3"
              >
                <figcaption className="flex items-baseline justify-between gap-2 px-1">
                  <span className="text-xs font-semibold text-on-surface">
                    {distribution.label}
                  </span>
                  <span className="text-xs text-muted">{distribution.unit}</span>
                </figcaption>
                <div className="mt-1 h-[180px] w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={distribution.bins}
                      margin={{ top: 8, right: 8, bottom: 0, left: -18 }}
                    >
                      <CartesianGrid
                        stroke="var(--chart-grid)"
                        strokeDasharray="3 3"
                        vertical={false}
                      />
                      <XAxis
                        dataKey="label"
                        interval="preserveStartEnd"
                        tickFormatter={(label: string) =>
                          label.split("–")[0] ?? label
                        }
                        tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
                        stroke="var(--chart-axis)"
                        minTickGap={18}
                      />
                      <YAxis
                        tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
                        stroke="var(--chart-axis)"
                        tickFormatter={(value: number) =>
                          value >= 60
                            ? `${Math.round(value / 60)}m`
                            : `${Math.round(value)}s`
                        }
                        width={44}
                      />
                      <Tooltip
                        content={<DistributionTooltip />}
                        cursor={{ fill: "var(--chart-highlight)" }}
                      />
                      <Bar
                        dataKey="seconds"
                        fill={DIST_COLOR[distribution.id] ?? "var(--chart-power)"}
                        radius={[3, 3, 0, 0]}
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </figure>
            ))}
          </div>
        </div>
      ) : null}

      {peakGroups.length > 0 ? (
        <div className="mt-6 min-w-0">
          <h3 className="text-sm font-semibold text-on-surface">Peak efforts</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            Best mean power and heart rate over a window, and fastest times at
            set distances.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {peakGroups.map((entry) => (
              <div
                key={entry.group}
                className="min-w-0 rounded-xl border border-outline bg-surface-muted/30 p-4"
              >
                <h4 className="text-xs font-semibold text-muted">
                  {entry.group}
                </h4>
                <dl className="mt-2 divide-y divide-outline">
                  {entry.rows.map((row) => (
                    <div
                      key={row.id}
                      className="flex items-baseline justify-between gap-3 py-1.5"
                    >
                      <dt className="text-sm text-muted">{row.label}</dt>
                      <dd className="tnum text-right text-sm font-semibold text-on-surface">
                        {row.value}
                        {row.detail ? (
                          <span className="ml-1.5 text-xs font-normal text-muted">
                            {row.detail}
                          </span>
                        ) : null}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {activePair ? (
        <div className="mt-6 min-w-0">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-on-surface">
                Scatter graph
              </h3>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                One dot per recorded sample. A tight cloud means the two
                channels move together.
              </p>
            </div>
            <label className="block min-w-0">
              <span className="mb-1 block text-xs font-medium text-muted">
                Compare
              </span>
              <select
                value={activePair.id}
                onChange={(event) => setPairId(event.target.value)}
                className="h-9 max-w-full rounded-lg border border-outline-strong bg-surface px-3 text-sm text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {scatterPairs.map((pair) => (
                  <option key={pair.id} value={pair.id}>
                    {pair.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {scatter ? (
            <>
              <div className="mt-3 h-[240px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart margin={{ top: 8, right: 16, bottom: 8, left: 0 }}>
                    <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" />
                    <XAxis
                      type="number"
                      dataKey="x"
                      name={scatter.xLabel}
                      reversed={reverseX}
                      domain={["auto", "auto"]}
                      tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                      stroke="var(--chart-axis)"
                      tickFormatter={(value: number) =>
                        Number.isInteger(value) ? String(value) : value.toFixed(1)
                      }
                    />
                    <YAxis
                      type="number"
                      dataKey="y"
                      name={scatter.yLabel}
                      domain={["auto", "auto"]}
                      tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                      stroke="var(--chart-axis)"
                      width={44}
                      tickFormatter={(value: number) =>
                        Number.isInteger(value) ? String(value) : value.toFixed(1)
                      }
                    />
                    <Tooltip
                      content={<ScatterTooltip series={scatter} />}
                      cursor={{ strokeDasharray: "3 3", stroke: "var(--chart-axis)" }}
                    />
                    <Scatter
                      data={scatter.points}
                      fill={
                        activePair.x === "power"
                          ? "var(--chart-power)"
                          : activePair.x === "coreTemp"
                            ? "var(--chart-core)"
                            : "var(--chart-elevation)"
                      }
                      fillOpacity={0.65}
                      isAnimationActive={false}
                    />
                  </ScatterChart>
                </ResponsiveContainer>
              </div>
              <p className="mt-1 text-xs text-muted">
                X: {scatter.xLabel} ({scatter.xUnit || "value"}
                {reverseX ? ", faster to the right" : ""}) · Y: {scatter.yLabel}{" "}
                ({scatter.yUnit || "value"})
              </p>
            </>
          ) : (
            <p className="mt-3 rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-3 text-sm text-muted">
              Not enough paired samples for this scatter graph.
            </p>
          )}
        </div>
      ) : null}

      {grid.total > 0 ? (
        <div className="mt-6 min-w-0">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-on-surface">Raw data</h3>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                Showing {grid.rows.length} of {grid.total} recorded samples.
              </p>
            </div>
          </div>
          <div className="mt-2 max-w-full overflow-x-auto rounded-xl border border-outline">
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">
                Raw stream samples for every recorded channel
              </caption>
              <thead>
                <tr className="border-b border-outline bg-surface-muted/60 text-muted">
                  {grid.columns.map((column, index) => (
                    <th
                      key={column.id}
                      scope="col"
                      className={
                        index === 0
                          ? "sticky left-0 whitespace-nowrap bg-surface px-3 py-2 font-medium"
                          : "whitespace-nowrap px-3 py-2 font-medium"
                      }
                    >
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline">
                {grid.rows.map((row) => (
                  <tr key={row.index}>
                    <th
                      scope="row"
                      className="tnum sticky left-0 whitespace-nowrap bg-surface px-3 py-1.5 font-medium text-on-surface"
                    >
                      {row.time}
                    </th>
                    {row.cells.map((cell, index) => (
                      <td
                        key={grid.columns[index + 1]?.id ?? index}
                        className="tnum whitespace-nowrap px-3 py-1.5 text-on-surface"
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {remaining > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRowLimit((limit) => limit + 120)}
              >
                Show more rows
              </Button>
              {remaining > 120 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setRowLimit(grid.total)}
                >
                  Show all {grid.total} rows
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
