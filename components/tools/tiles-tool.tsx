"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Box,
  Grid3x3,
  Layers,
  LoaderCircle,
  MapPin,
  TrendingUp,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { ChartTooltipCard } from "@/components/fitness/chart-tooltip";
import { EmptyPanel } from "@/components/fitness/empty-panel";
import { SectionError } from "@/components/fitness/section-error";
import { TilesMap } from "@/components/tools/tiles-map";
import { buttonClassName } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { useHeatmapActivities } from "@/hooks/use-calendar-data";
import { useHeatmapRoutes } from "@/hooks/use-activity-heatmap";
import { useTodayKey } from "@/hooks/use-today-key";
import {
  allHeatmapStart,
  HEATMAP_ALL_RANGE_DAYS,
  selectAllHeatmapActivities,
} from "@/lib/activity-heatmap";
import { formatDateRange, formatMonthShortYear } from "@/lib/calendar-format";
import type { DateRange } from "@/lib/calendar";
import { addDays } from "@/lib/date-keys";
import {
  buildExplorerStats,
  collectVisitedTiles,
} from "@/lib/explorer-tiles";

/** Cap route stream requests so the tile map stays responsive. */
const MAX_TILE_ACTIVITIES = 180;

const RANGE_OPTIONS = [
  { value: "90d", label: "90 days" },
  { value: "1y", label: "1 year" },
  { value: "all", label: "All" },
] as const;
type TileRangeId = (typeof RANGE_OPTIONS)[number]["value"];

const numberFormat = new Intl.NumberFormat("en-US");

function formatCount(value: number): string {
  return numberFormat.format(value);
}

type GrowthPoint = {
  month: string;
  label: string;
  added: number;
  cumulative: number;
};

type GrowthTooltipProps = {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: GrowthPoint }>;
};

function GrowthTooltip({ active, payload }: GrowthTooltipProps) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <ChartTooltipCard
      title={point.label}
      subtitle="Explored tiles"
      items={[
        {
          key: "added",
          label: "New tiles",
          value: formatCount(point.added),
          color: "var(--chart-pace)",
        },
        {
          key: "cumulative",
          label: "Total tiles",
          value: formatCount(point.cumulative),
          color: "var(--chart-ctl)",
        },
      ]}
    />
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="min-w-0 rounded-2xl border border-outline bg-surface-muted/40 p-4">
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
        <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.8} />
        <span className="min-w-0 leading-tight">{label}</span>
      </div>
      <p className="tnum display-number mt-2 text-[1.6rem] leading-none text-on-surface">
        {value}
      </p>
      {hint ? <p className="tnum mt-1.5 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

function TilesSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading tiles" className="space-y-4">
      <span className="sr-only">Loading explored tiles...</span>
      <div aria-hidden="true">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-[104px] w-full" rounded="2xl" />
          ))}
        </div>
        <Skeleton
          className="mt-4 h-[380px] w-full sm:h-[460px]"
          rounded="2xl"
        />
      </div>
    </div>
  );
}

/**
 * Explorer tiles counter: which geohash-6 cells the athlete's GPS routes have
 * visited, with connected clusters, the largest full square, and tile growth.
 */
export function TilesTool({
  intervalsConnected = true,
}: {
  intervalsConnected?: boolean;
}) {
  const today = useTodayKey();
  const [rangeId, setRangeId] = useState<TileRangeId>("90d");

  const range = useMemo<DateRange | null>(() => {
    if (!today) return null;
    if (rangeId === "90d") return { from: addDays(today, -89), to: today };
    if (rangeId === "1y") return { from: addDays(today, -364), to: today };
    return {
      from: allHeatmapStart(today, HEATMAP_ALL_RANGE_DAYS),
      to: today,
    };
  }, [rangeId, today]);

  const activitiesQuery = useHeatmapActivities(
    intervalsConnected ? range : null,
  );
  const selected = useMemo(() => {
    if (!range) return [];
    return selectAllHeatmapActivities(
      activitiesQuery.data ?? [],
      range.from,
      range.to,
      MAX_TILE_ACTIVITIES,
    );
  }, [activitiesQuery.data, range]);

  const routesResult = useHeatmapRoutes(selected);

  const tiles = useMemo(
    () =>
      collectVisitedTiles(
        routesResult.routes.map((route) => ({
          date: route.date,
          points: route.points,
        })),
      ),
    [routesResult.routes],
  );

  const stats = useMemo(
    () => (today ? buildExplorerStats(tiles, today) : null),
    [tiles, today],
  );

  const growth = useMemo<GrowthPoint[]>(
    () =>
      (stats?.overTime ?? []).map((point) => ({
        month: point.month,
        label: formatMonthShortYear(`${point.month}-01`),
        added: point.added,
        cumulative: point.cumulative,
      })),
    [stats],
  );

  const activitiesLoading =
    activitiesQuery.isPending || activitiesQuery.isPlaceholderData;
  const showActivitiesError =
    activitiesQuery.isError && !activitiesQuery.data && !activitiesLoading;
  const initialLoading =
    !today ||
    activitiesLoading ||
    (routesResult.pending > 0 && tiles.length === 0);
  const rangeKey = `${rangeId}:${range?.from ?? ""}:${range?.to ?? ""}`;

  let content: React.ReactNode;
  if (!intervalsConnected) {
    content = (
      <EmptyPanel
        pose="plan"
        icon={Grid3x3}
        title="Connect intervals.icu to count your tiles"
        body="The tiles counter reads GPS routes from intervals.icu. Connect your account in Settings, then come back."
      >
        <Link
          href="/settings"
          className={buttonClassName({ variant: "outline", size: "sm" })}
        >
          Open settings
        </Link>
      </EmptyPanel>
    );
  } else if (showActivitiesError) {
    content = (
      <SectionError
        title="Tiles could not load"
        error={activitiesQuery.error}
        onRetry={() => void activitiesQuery.refetch()}
        isRetrying={activitiesQuery.isFetching}
      />
    );
  } else if (initialLoading || !stats) {
    content = <TilesSkeleton />;
  } else {
    const squareSize = stats.maxSquare.size;
    const historyLine =
      stats.firstDate && stats.lastDate
        ? formatDateRange(stats.firstDate, stats.lastDate)
        : stats.lastDate
          ? formatDateRange(stats.lastDate, stats.lastDate)
          : null;
    const pendingRoutes = routesResult.pending;
    const loadedRoutes = routesResult.total - pendingRoutes;
    content = (
      <div className="space-y-4">
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            icon={Grid3x3}
            label="Tiles visited"
            value={formatCount(stats.total)}
            hint="Unique geohash-6 cells"
          />
          <StatCard
            icon={Layers}
            label="Max connected"
            value={formatCount(stats.maxConnected)}
            hint="Largest edge-connected group"
          />
          <StatCard
            icon={Box}
            label="Max square"
            value={squareSize > 0 ? `${squareSize} × ${squareSize}` : "—"}
            hint={
              squareSize > 0
                ? `${formatCount(squareSize * squareSize)} tiles without gaps`
                : "No full square yet"
            }
          />
          <StatCard
            icon={TrendingUp}
            label="New in last 30 days"
            value={formatCount(stats.recentCount)}
            hint="Tiles visited in the last month"
          />
        </dl>

        {historyLine || routesResult.failed > 0 || pendingRoutes > 0 ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted">
            {historyLine ? (
              <p className="tnum">Tile history: {historyLine}</p>
            ) : null}
            {routesResult.failed > 0 ? (
              <p className="tnum">
                {routesResult.failed}{" "}
                {routesResult.failed === 1 ? "route" : "routes"} could not load
              </p>
            ) : null}
            {pendingRoutes > 0 && routesResult.total > 0 ? (
              <p className="tnum inline-flex items-center gap-1.5 font-medium">
                <LoaderCircle
                  aria-hidden="true"
                  className="size-3.5 animate-spin"
                />
                Loading routes… {loadedRoutes} of {routesResult.total}
              </p>
            ) : null}
          </div>
        ) : null}

        <TilesMap tiles={tiles} maxSquare={stats.maxSquare} rangeKey={rangeKey} />

        {growth.length > 0 ? (
          <section aria-labelledby="tile-growth-heading" className="pt-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h3
                id="tile-growth-heading"
                className="text-sm font-semibold text-on-surface"
              >
                Tile growth
              </h3>
              <ul
                aria-label="Chart legend"
                className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted"
              >
                <li className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="size-2.5 rounded-sm bg-[var(--chart-pace)]"
                  />
                  New tiles
                </li>
                <li className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="h-0.5 w-4 rounded-full bg-[var(--chart-ctl)]"
                  />
                  Total tiles
                </li>
              </ul>
            </div>
            <div className="summary-chart mt-2 h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={growth}
                  margin={{ top: 12, right: 10, bottom: 0, left: -12 }}
                  accessibilityLayer
                >
                  <CartesianGrid
                    vertical={false}
                    stroke="var(--chart-grid)"
                    strokeDasharray="3 6"
                  />
                  <XAxis
                    dataKey="label"
                    tickLine={false}
                    axisLine={false}
                    tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                    tickMargin={8}
                    minTickGap={16}
                  />
                  <YAxis
                    width={36}
                    allowDecimals={false}
                    tickLine={false}
                    axisLine={false}
                    tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--chart-highlight)" }}
                    content={<GrowthTooltip />}
                    wrapperStyle={{ outline: "none" }}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="added"
                    name="New tiles"
                    fill="var(--chart-pace)"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="cumulative"
                    name="Total tiles"
                    stroke="var(--chart-ctl)"
                    strokeWidth={2.25}
                    dot={
                      growth.length <= 24
                        ? { r: 2.2, fill: "var(--chart-ctl)", strokeWidth: 0 }
                        : false
                    }
                    activeDot={{ r: 3.5, strokeWidth: 0 }}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="sr-only">
              New tiles per month and cumulative tile count across{" "}
              {growth.length} {growth.length === 1 ? "month" : "months"}.
            </p>
          </section>
        ) : null}

        <p className="flex items-start gap-1.5 text-xs leading-relaxed text-muted">
          <MapPin
            aria-hidden="true"
            className="mt-0.5 size-3.5 shrink-0"
            strokeWidth={1.8}
          />
          Tiles use the standard six-character geohash grid. Routes are
          requested newest first, up to {MAX_TILE_ACTIVITIES} activities in the
          selected period.
        </p>
      </div>
    );
  }

  return (
    <section
      aria-labelledby="tiles-heading"
      className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2
            id="tiles-heading"
            className="display-title min-w-0 text-[1.35rem] text-on-surface"
          >
            Tiles
          </h2>
          <p className="mt-0.5 max-w-2xl text-sm leading-relaxed text-muted">
            Geohash-6 tiles your GPS routes have visited. Each tile is about 1.2
            × 0.6 km.
          </p>
        </div>
        {intervalsConnected ? (
          <div className="shrink-0">
            <span
              id="tiles-range-label"
              className="block text-xs font-medium text-muted"
            >
              Period
            </span>
            <SegmentedControl
              className="mt-1.5"
              name="tiles-range"
              value={rangeId}
              options={RANGE_OPTIONS}
              onChange={setRangeId}
              labelledBy="tiles-range-label"
            />
          </div>
        ) : null}
      </div>

      <div className="mt-5 border-t border-outline pt-5">{content}</div>
    </section>
  );
}
