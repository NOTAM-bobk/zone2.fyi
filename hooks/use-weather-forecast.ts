"use client";

import { useQuery } from "@tanstack/react-query";
import type { RoutePoint } from "@/lib/activity-route";
import { apiJson } from "@/lib/api-client";
import { apiRetryDelay, shouldRetryApiQuery } from "@/lib/query-retry";
import type { HourlyForecastLookupResult } from "@/lib/weather";

const HOURLY_STALE_MS = 10 * 60 * 1_000;

export function hourlyForecastQueryKey(location: RoutePoint) {
  return [
    "weather",
    "hourly",
    location.latitude.toFixed(4),
    location.longitude.toFixed(4),
  ] as const;
}

export async function fetchHourlyForecast(
  location: RoutePoint,
): Promise<HourlyForecastLookupResult> {
  const params = new URLSearchParams({
    lat: location.latitude.toFixed(4),
    lon: location.longitude.toFixed(4),
  });
  return apiJson<HourlyForecastLookupResult>(
    `/api/weather/forecast?${params.toString()}`,
  );
}

/** Hourly forecast for a place, used by the weather training planner. */
export function useHourlyForecast(
  location: RoutePoint | null,
  enabled = true,
) {
  return useQuery<HourlyForecastLookupResult, Error>({
    queryKey: location
      ? hourlyForecastQueryKey(location)
      : (["weather", "hourly", "idle"] as const),
    queryFn: () => {
      if (!location) throw new Error("No forecast location.");
      return fetchHourlyForecast(location);
    },
    enabled: enabled && location !== null,
    staleTime: HOURLY_STALE_MS,
    retry: shouldRetryApiQuery,
    retryDelay: apiRetryDelay,
  });
}
