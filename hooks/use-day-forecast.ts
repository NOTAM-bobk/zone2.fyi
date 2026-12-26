"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchActivityStreams } from "@/hooks/use-activity-detail";
import { firstRoutePoint, type RoutePoint } from "@/lib/activity-route";
import { apiJson } from "@/lib/api-client";
import { apiRetryDelay, shouldRetryApiQuery } from "@/lib/query-retry";
import type { DayForecastLookupResult } from "@/lib/weather";

const LOCATION_STALE_MS = 30 * 60 * 1_000;
const FORECAST_STALE_MS = 15 * 60 * 1_000;

export function forecastLocationQueryKey(activityIds: readonly string[]) {
  return ["calendar", "weather", "location", ...activityIds] as const;
}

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

/**
 * Find a forecast location from the newest activities that have a GPS track.
 * The first route point is the same place used for activity weather.
 */
export function useForecastLocation(
  activityIds: readonly string[],
  enabled: boolean,
) {
  return useQuery<RoutePoint | null, Error>({
    queryKey: forecastLocationQueryKey(activityIds),
    queryFn: async () => {
      for (const id of activityIds) {
        try {
          const streams = await fetchActivityStreams(id);
          const point = firstRoutePoint(streams);
          if (point) return point;
        } catch {
          // A missing or failed activity should not block the next candidate.
        }
      }
      return null;
    },
    enabled: enabled && activityIds.length > 0,
    staleTime: LOCATION_STALE_MS,
    retry: false,
  });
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
