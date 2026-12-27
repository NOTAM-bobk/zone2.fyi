"use client";

import { useQuery } from "@tanstack/react-query";
import type { RoutePoint } from "@/lib/activity-route";
import { apiJson } from "@/lib/api-client";
import { apiRetryDelay, shouldRetryApiQuery } from "@/lib/query-retry";
import type { DayForecastLookupResult } from "@/lib/weather";

const FORECAST_STALE_MS = 15 * 60 * 1_000;

export function dayForecastQueryKey(dateKey: string, location: RoutePoint) {
  return [
    "calendar",
    "weather",
    "day",
    dateKey,
    location.latitude.toFixed(5),
    location.longitude.toFixed(5),
  ] as const;
}

export async function fetchDayForecast(
  location: RoutePoint,
  dateKey: string,
): Promise<DayForecastLookupResult> {
  const params = new URLSearchParams({
    lat: location.latitude.toFixed(5),
    lon: location.longitude.toFixed(5),
    date: dateKey,
  });
  return apiJson<DayForecastLookupResult>(
    `/api/weather/day?${params.toString()}`,
  );
}

/** Daily forecast for a calendar day at the given place. */
export function useDayForecast(
  location: RoutePoint | null,
  dateKey: string,
  enabled: boolean,
) {
  return useQuery<DayForecastLookupResult, Error>({
    queryKey: location
      ? dayForecastQueryKey(dateKey, location)
      : (["calendar", "weather", "day", "idle"] as const),
    queryFn: () => {
      if (!location) throw new Error("No forecast location.");
      return fetchDayForecast(location, dateKey);
    },
    enabled: enabled && location !== null,
    staleTime: FORECAST_STALE_MS,
    retry: shouldRetryApiQuery,
    retryDelay: apiRetryDelay,
  });
}
