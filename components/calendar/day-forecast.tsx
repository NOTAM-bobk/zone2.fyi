"use client";

import type { ReactNode } from "react";
import {
  CloudSun,
  Droplets,
  LocateFixed,
  RefreshCw,
  Thermometer,
  Wind,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useDayForecast } from "@/hooks/use-day-forecast";
import {
  useUserLocation,
  userLocationMessage,
} from "@/hooks/use-user-location";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { formatSpeed, formatTemperature, type UnitSystem } from "@/lib/units";
import { windDirectionLabel, type DayWeatherForecast } from "@/lib/weather";

type ForecastStat = { label: string; value: string };

function buildForecastStats(
  forecast: DayWeatherForecast,
  unitSystem: UnitSystem,
): ForecastStat[] {
  const stats: ForecastStat[] = [];
  if (forecast.highTemperatureC !== null) {
    stats.push({
      label: "High",
      value: formatTemperature(forecast.highTemperatureC, unitSystem),
    });
  }
  if (forecast.lowTemperatureC !== null) {
    stats.push({
      label: "Low",
      value: formatTemperature(forecast.lowTemperatureC, unitSystem),
    });
  }
  if (forecast.precipitationChancePercent !== null) {
    stats.push({
      label: "Rain chance",
      value: `${Math.round(forecast.precipitationChancePercent)}%`,
    });
  }
  if (forecast.windSpeedMps !== null) {
    const direction = windDirectionLabel(forecast.windDirectionDeg);
    stats.push({
      label: "Wind",
      value: [formatSpeed(forecast.windSpeedMps, unitSystem), direction]
        .filter(Boolean)
        .join(" "),
    });
  }
  return stats;
}

function ForecastSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading forecast">
      <span className="sr-only">Loading forecast...</span>
      <div aria-hidden="true">
        <Skeleton className="h-4 w-32" rounded="md" />
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <div
              key={index}
              className="rounded-2xl bg-surface-container/55 px-3.5 py-3"
            >
              <Skeleton className="h-2.5 w-12" rounded="md" />
              <Skeleton className="mt-2.5 h-4 w-16" rounded="md" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function ForecastNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-2xl bg-surface-muted/60 px-3.5 py-3 text-sm leading-relaxed text-muted">
      {children}
    </p>
  );
}

function ForecastCard({
  forecast,
  unitSystem,
}: {
  forecast: DayWeatherForecast;
  unitSystem: UnitSystem;
}) {
  const stats = buildForecastStats(forecast, unitSystem);
  const isNws = forecast.source === "nws";
  const providerLabel = isNws ? "National Weather Service" : "Open-Meteo.com";
  const providerHref = isNws
    ? "https://www.weather.gov/"
    : "https://open-meteo.com/";

  return (
    <>
      <p className="text-[0.95rem] font-semibold text-on-surface">
        {forecast.summary}
      </p>
      {stats.length > 0 ? (
        <dl className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {stats.map((stat) => {
            const Icon =
              stat.label === "Wind"
                ? Wind
                : stat.label === "Rain chance"
                  ? Droplets
                  : Thermometer;
            return (
              <div
                key={stat.label}
                className="min-w-0 rounded-2xl bg-surface-container/55 px-3.5 py-3"
              >
                <dt className="flex items-center gap-1.5 truncate text-[0.62rem] font-semibold text-muted">
                  <Icon
                    aria-hidden="true"
                    className="size-3 shrink-0"
                    strokeWidth={1.9}
                  />
                  {stat.label}
                </dt>
                <dd className="tnum mt-1 text-[0.9rem] font-semibold leading-snug text-on-surface">
                  {stat.value}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : null}
      <p className="mt-2.5 text-[0.68rem] text-muted">
        Forecast · Weather data by{" "}
        <a
          href={providerHref}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-outline-strong underline-offset-2 transition-colors hover:text-on-surface"
        >
          {providerLabel}
        </a>
      </p>
    </>
  );
}

/**
 * Weather for a future day in the day popup. The place comes from the
 * browser's location, so no activity with GPS is needed. The server looks up
 * the NWS forecast with an Open-Meteo fallback.
 */
export function DayForecast({
  dateKey,
  enabled,
}: {
  dateKey: string;
  enabled: boolean;
}) {
  const unitSystem = useUnitSystem();
  const locationQuery = useUserLocation(enabled);
  const location = locationQuery.data?.point ?? null;
  const forecastQuery = useDayForecast(
    location,
    dateKey,
    enabled && location !== null,
  );
  const result = forecastQuery.data;
  const forecast = result?.ok ? result.forecast : null;

  let body: ReactNode;
  if (locationQuery.isPending) {
    body = <ForecastSkeleton />;
  } else if (!location) {
    body = (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-outline bg-surface-muted/60 px-4 py-3 text-sm text-muted">
        <span>
          {userLocationMessage(locationQuery.data?.reason ?? "unavailable")}
        </span>
        <button
          type="button"
          onClick={() => void locationQuery.refetch()}
          disabled={locationQuery.isFetching}
          className="inline-flex items-center gap-1.5 rounded-full border border-outline px-3 py-1.5 text-xs font-semibold text-on-surface transition-colors hover:bg-surface-muted disabled:opacity-60"
        >
          {locationQuery.isFetching ? (
            <RefreshCw aria-hidden="true" className="size-3.5 animate-spin" />
          ) : (
            <LocateFixed aria-hidden="true" className="size-3.5" />
          )}
          Try again
        </button>
      </div>
    );
  } else if (forecastQuery.isPending) {
    body = <ForecastSkeleton />;
  } else if (forecastQuery.isError) {
    body = (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-outline bg-surface-muted/60 px-4 py-3 text-sm text-muted">
        <span>Forecast could not load right now.</span>
        <button
          type="button"
          onClick={() => void forecastQuery.refetch()}
          disabled={forecastQuery.isFetching}
          className="inline-flex items-center gap-1.5 rounded-full border border-outline px-3 py-1.5 text-xs font-semibold text-on-surface transition-colors hover:bg-surface-muted disabled:opacity-60"
        >
          {forecastQuery.isFetching ? (
            <RefreshCw
              aria-hidden="true"
              className="size-3.5 animate-spin"
            />
          ) : (
            <RefreshCw aria-hidden="true" className="size-3.5" />
          )}
          Try again
        </button>
      </div>
    );
  } else if (!forecast) {
    body = (
      <ForecastNote>
        {result && !result.ok
          ? result.message
          : "Forecast is not available for this day."}
      </ForecastNote>
    );
  } else {
    body = <ForecastCard forecast={forecast} unitSystem={unitSystem} />;
  }

  return (
    <section aria-labelledby="day-sheet-forecast">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CloudSun aria-hidden="true" className="size-4 text-secondary" />
          <h3
            id="day-sheet-forecast"
            className="text-sm font-semibold text-on-surface"
          >
            Forecast
          </h3>
        </div>
        {forecast?.source === "nws" && forecast.locationLabel ? (
          <span className="text-xs text-muted">{forecast.locationLabel}</span>
        ) : null}
      </div>
      <div className="mt-3">{body}</div>
    </section>
  );
}
