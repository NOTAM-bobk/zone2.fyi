"use client";

import { useMemo } from "react";
import Link from "next/link";
import { RefreshCw, Wind } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useActivityWeather } from "@/hooks/use-activity-detail";
import {
  useUserLocation,
  userLocationMessage,
} from "@/hooks/use-user-location";
import type { ActivityStreams } from "@/lib/intervals/types";
import {
  formatSpeed,
  formatTemperature,
  type UnitSystem,
} from "@/lib/units";
import { windDirectionLabel } from "@/lib/weather";
import {
  THERMAL_STRESS_LABELS,
  analyzeActivityWeather,
  type GeoPointLike,
} from "@/lib/weather-analysis";

const WIND_SEGMENT_COLORS = {
  headwind: "var(--zone-5)",
  tailwind: "var(--data)",
  crosswind: "var(--chart-temp)",
  calm: "var(--chart-daily)",
} as const;

type WindSegment = {
  key: keyof typeof WIND_SEGMENT_COLORS;
  label: string;
  percent: number;
  color: string;
};

function AnalysisSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading weather analysis" className="mt-4">
      <span className="sr-only">Loading weather analysis...</span>
      <div aria-hidden="true">
        <Skeleton className="h-4 w-64 max-w-full" rounded="md" />
        <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-16" rounded="xl" />
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Advanced weather breakdown for an activity: feels-like temperature, heat
 * stress, how the wind lined up with the GPS route, and an estimated time
 * effect. Shares the weather lookup with the card above it.
 */
export function ActivityWeatherAnalysis({
  activityId,
  latitude,
  longitude,
  at,
  type,
  durationSeconds,
  streams,
  unitSystem,
}: {
  activityId: string;
  latitude: number | null;
  longitude: number | null;
  at: string;
  type: string | null;
  durationSeconds: number | null;
  streams: Pick<ActivityStreams, "latitude" | "longitude"> | null;
  unitSystem: UnitSystem;
}) {
  const activityLocation =
    latitude !== null && longitude !== null ? { latitude, longitude } : null;
  const userLocationQuery = useUserLocation(activityLocation === null);
  const location = activityLocation ?? userLocationQuery.data?.point ?? null;
  const query = useActivityWeather(activityId, location, at);
  const result = query.data;
  const weather = result?.ok ? result.weather : null;

  const points = useMemo<GeoPointLike[] | null>(() => {
    if (!streams) return null;
    const count = Math.min(streams.latitude.length, streams.longitude.length);
    if (count < 2) return null;
    const stride = Math.max(1, Math.floor(count / 400));
    const list: GeoPointLike[] = [];
    for (let index = 0; index < count; index += stride) {
      const lat = streams.latitude[index];
      const lng = streams.longitude[index];
      if (
        typeof lat === "number" &&
        Number.isFinite(lat) &&
        typeof lng === "number" &&
        Number.isFinite(lng)
      ) {
        list.push({ latitude: lat, longitude: lng });
      }
    }
    return list.length >= 2 ? list : null;
  }, [streams]);

  const analysis = useMemo(
    () =>
      weather
        ? analyzeActivityWeather({ weather, points, type, units: unitSystem })
        : null,
    [weather, points, type, unitSystem],
  );

  let content: React.ReactNode;
  if (activityLocation === null && !location && userLocationQuery.isPending) {
    content = <AnalysisSkeleton />;
  } else if (!location) {
    content = (
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface-muted/60 p-4">
        <p className="text-sm text-muted">
          {userLocationMessage(userLocationQuery.data?.reason ?? "unavailable")}
        </p>
        <button
          type="button"
          onClick={() => void userLocationQuery.refetch()}
          disabled={userLocationQuery.isFetching}
          className="inline-flex items-center gap-2 rounded-lg border border-outline-strong bg-surface px-4 py-2 text-xs font-semibold text-on-surface transition-colors hover:bg-surface-muted disabled:opacity-60"
        >
          <RefreshCw
            aria-hidden="true"
            className={
              userLocationQuery.isFetching
                ? "size-4 animate-spin"
                : "size-4"
            }
          />
          Try again
        </button>
      </div>
    );
  } else if (query.isPending) {
    content = <AnalysisSkeleton />;
  } else if (query.isError) {
    content = (
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface-muted/60 p-4">
        <p className="text-sm text-muted">
          Weather analysis could not load right now.
        </p>
        <button
          type="button"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          className="inline-flex items-center gap-2 rounded-lg border border-outline-strong bg-surface px-4 py-2 text-xs font-semibold text-on-surface transition-colors hover:bg-surface-muted disabled:opacity-60"
        >
          <RefreshCw
            aria-hidden="true"
            className={query.isFetching ? "size-4 animate-spin" : "size-4"}
          />
          Try again
        </button>
      </div>
    );
  } else if (!result || !result.ok || !analysis || !weather) {
    content = (
      <p className="mt-4 rounded-xl bg-surface-muted/60 p-4 text-sm leading-relaxed text-muted">
        {result && !result.ok
          ? result.message
          : "Weather analysis needs weather at the activity start time."}
      </p>
    );
  } else {
    const perceived = analysis.perceivedTemperatureC;
    const thermalStress = analysis.thermalStress;
    const weatherWindDirection = windDirectionLabel(weather.windDirectionDeg);
    const windAtStart =
      weather.windSpeedMps === null
        ? "—"
        : [
            formatSpeed(weather.windSpeedMps, unitSystem),
            weatherWindDirection ? `from ${weatherWindDirection}` : null,
          ]
            .filter(Boolean)
            .join(" ");

    const tiles: { label: string; value: string; hint?: string }[] = [];
    if (perceived !== null && thermalStress !== null) {
      tiles.push({
        label: "Feels like",
        value: formatTemperature(perceived, unitSystem),
        hint: THERMAL_STRESS_LABELS[thermalStress],
      });
    }
    tiles.push({
      label: "Wind at start",
      value: windAtStart,
      hint:
        weather.windGustMps !== null
          ? `Gusts ${formatSpeed(weather.windGustMps, unitSystem)}`
          : undefined,
    });
    if (analysis.estimatedImpactPercent !== null) {
      const impact = analysis.estimatedImpactPercent;
      tiles.push({
        label: "Wind time effect",
        value:
          Math.abs(impact) < 0.5
            ? "Neutral"
            : `${Math.abs(Math.round(impact))}% ${impact > 0 ? "slower" : "faster"}`,
        hint:
          Math.abs(impact) < 0.5
            ? "Headwind and tailwind balanced out"
            : "Estimated from the route heading",
      });
    } else {
      tiles.push({
        label: "Route wind",
        value: "No GPS track",
        hint: "Add a route to split headwind and tailwind",
      });
    }

    const routeWind = analysis.routeWind;
    const segments: WindSegment[] =
      routeWind && routeWind.hasRoute
        ? (
            [
              {
                key: "headwind",
                label: "Headwind",
                percent: routeWind.headwindPercent,
                color: WIND_SEGMENT_COLORS.headwind,
              },
              {
                key: "tailwind",
                label: "Tailwind",
                percent: routeWind.tailwindPercent,
                color: WIND_SEGMENT_COLORS.tailwind,
              },
              {
                key: "crosswind",
                label: "Crosswind",
                percent: routeWind.crosswindPercent,
                color: WIND_SEGMENT_COLORS.crosswind,
              },
              {
                key: "calm",
                label: "Calm",
                percent: routeWind.calmPercent,
                color: WIND_SEGMENT_COLORS.calm,
              },
            ] satisfies WindSegment[]
          ).filter((segment) => segment.percent > 0)
        : [];

    const notes = [...analysis.notes];
    if (
      typeof durationSeconds === "number" &&
      durationSeconds >= 5_400 &&
      perceived !== null &&
      perceived >= 20
    ) {
      notes.push(
        "This session ran long in warm conditions. Carry extra fluids on similar days.",
      );
    }
    const shownNotes = notes.slice(0, 5);

    content = (
      <>
        <p className="mt-3 text-sm font-medium leading-relaxed text-on-surface">
          {analysis.summary}
        </p>

        <dl className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
          {tiles.map((tile) => (
            <div
              key={tile.label}
              className="min-w-0 rounded-xl bg-surface-container/45 p-4"
            >
              <dt className="truncate text-xs font-medium text-muted">
                {tile.label}
              </dt>
              <dd className="tnum mt-2 break-words text-sm font-semibold leading-snug text-on-surface">
                {tile.value}
              </dd>
              {tile.hint ? (
                <dd className="mt-1 text-xs leading-snug text-muted">
                  {tile.hint}
                </dd>
              ) : null}
            </div>
          ))}
        </dl>

        {segments.length > 0 && analysis.windEffect ? (
          <div className="mt-4 rounded-xl bg-surface-muted/50 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h3 className="text-xs font-medium text-muted">
                Wind along the route
              </h3>
              <p className="text-xs font-medium text-on-surface">
                {analysis.windEffect}
              </p>
            </div>
            <div
              role="img"
              aria-label={`Route wind split: ${segments
                .map((segment) => `${segment.label.toLowerCase()} ${segment.percent}%`)
                .join(", ")}`}
              className="mt-2.5 flex h-2.5 w-full overflow-hidden rounded-full bg-surface-strong"
            >
              {segments.map((segment) => (
                <div
                  key={segment.key}
                  className="h-full"
                  style={{
                    width: `${segment.percent}%`,
                    backgroundColor: segment.color,
                  }}
                />
              ))}
            </div>
            <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted">
              {segments.map((segment) => (
                <li
                  key={segment.key}
                  className="inline-flex items-center gap-1.5"
                >
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: segment.color }}
                  />
                  <span className="text-on-surface">{segment.label}</span>
                  <span className="tnum">{segment.percent}%</span>
                </li>
              ))}
            </ul>
            {routeWind && routeWind.hasRoute ? (
              <p className="tnum mt-2.5 text-xs text-muted">
                Mean headwind {formatSpeed(routeWind.meanHeadwindMps, unitSystem)}{" "}
                · mean tailwind {formatSpeed(routeWind.meanTailwindMps, unitSystem)}
              </p>
            ) : null}
          </div>
        ) : null}

        {shownNotes.length > 0 ? (
          <ul className="mt-4 space-y-1.5 text-sm leading-relaxed text-muted">
            {shownNotes.map((note) => (
              <li key={note} className="flex gap-2.5">
                <span
                  aria-hidden="true"
                  className="mt-2 size-1 shrink-0 rounded-full bg-muted"
                />
                <span>{note}</span>
              </li>
            ))}
          </ul>
        ) : null}

        <p className="mt-4 text-xs leading-relaxed text-muted">
          Wind and heat effects are estimates based on the weather at the start
          and the route heading. Use them as a guide, not a precise correction.
        </p>
      </>
    );
  }

  return (
    <section
      aria-labelledby="activity-weather-analysis-heading"
      className="rounded-2xl surface-3d p-6 shadow-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="activity-weather-analysis-heading"
          className="flex items-center gap-2 text-sm font-semibold text-on-surface"
        >
          <Wind
            aria-hidden="true"
            className="size-4 shrink-0 text-muted"
            strokeWidth={1.9}
          />
          Weather analysis
        </h2>
        <Link
          href="/weather"
          className="rounded-md text-xs font-medium text-secondary underline-offset-4 transition-colors hover:text-on-surface hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Plan your next session
        </Link>
      </div>
      {content}
    </section>
  );
}
