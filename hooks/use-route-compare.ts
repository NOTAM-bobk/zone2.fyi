"use client";

import { useMemo } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useActivitiesRange } from "@/hooks/use-activities";
import {
  activityStreamsQueryKey,
  fetchActivityStreams,
} from "@/hooks/use-activity-detail";
import { useRouteOverrides } from "@/hooks/use-route-overrides";
import { useTodayKey } from "@/hooks/use-today-key";
import { addDays } from "@/lib/date-keys";
import type { ActivityStreams, ActivitySummary } from "@/lib/intervals/types";
import {
  activityDateKey,
  extractRouteSignature,
  groupRoutes,
  isRouteCandidate,
  type RouteSignature,
} from "@/lib/route-compare";
import { applyRouteOverrides } from "@/lib/route-overrides";

const ROUTE_HISTORY_DAYS = 365;
const ROUTE_MAX_ACTIVITIES = 60;
const STREAM_STALE_MS = 30 * 60 * 1_000;

function sortNewestFirst(
  activities: readonly ActivitySummary[],
): ActivitySummary[] {
  return [...activities].sort((a, b) =>
    (b.startDateLocal ?? b.startDate ?? "").localeCompare(
      a.startDateLocal ?? a.startDate ?? "",
    ),
  );
}

/**
 * Load the athlete's last year of runs and rides, read their GPS streams, and
 * group activities that follow the same route. Streams are cached by
 * TanStack Query so opening a route detail does not fetch them again.
 */
export function useRouteCompare() {
  const todayKey = useTodayKey();
  const queryClient = useQueryClient();
  const {
    overrides,
    renameRoute,
    mergeRoutes,
    removeActivity,
    setRouteCommute,
    renameActivities,
  } = useRouteOverrides();
  const range = useMemo(
    () =>
      todayKey
        ? { from: addDays(todayKey, -(ROUTE_HISTORY_DAYS - 1)), to: todayKey }
        : null,
    [todayKey],
  );
  const activitiesQuery = useActivitiesRange(range);
  const activities = useMemo(
    () => activitiesQuery.data ?? [],
    [activitiesQuery.data],
  );

  const candidates = useMemo(() => {
    const byId = new Map<string, ActivitySummary>();
    for (const activity of activities) {
      if (!isRouteCandidate(activity)) continue;
      if (!activityDateKey(activity)) continue;
      byId.set(activity.id, activity);
    }
    return sortNewestFirst([...byId.values()]).slice(
      0,
      ROUTE_MAX_ACTIVITIES,
    );
  }, [activities]);

  const streamQueries = useQueries({
    queries: candidates.map((activity) => ({
      queryKey: activityStreamsQueryKey(activity.id),
      queryFn: () => fetchActivityStreams(activity.id),
      staleTime: STREAM_STALE_MS,
      retry: false as const,
    })),
  });

  // Stream data lives in the query cache; this key changes whenever any
  // stream arrives, so the grouping below recomputes only on new data.
  const streamKey = candidates
    .map((activity, index) => {
      const query = streamQueries[index];
      return `${activity.id}:${query?.status ?? "none"}:${query?.dataUpdatedAt ?? 0}`;
    })
    .join("|");

  const signatures = useMemo<RouteSignature[]>(() => {
    void streamKey;
    const result: RouteSignature[] = [];
    for (const activity of candidates) {
      const streams =
        queryClient.getQueryData<ActivityStreams | null>(
          activityStreamsQueryKey(activity.id),
        ) ?? null;
      if (!streams) continue;
      const signature = extractRouteSignature(activity, streams);
      if (signature) result.push(signature);
    }
    return result;
  }, [candidates, queryClient, streamKey]);

  const rawRoutes = useMemo(() => groupRoutes(signatures), [signatures]);
  const routes = useMemo(
    () => applyRouteOverrides(rawRoutes, overrides),
    [rawRoutes, overrides],
  );

  const streamsPending = streamQueries.some((query) => query.isPending);
  const streamsFetching = streamQueries.some(
    (query) => query.isFetching && !query.isPending,
  );
  const isLoading =
    todayKey === null ||
    activitiesQuery.isPending ||
    (candidates.length > 0 && streamsPending);

  return {
    routes,
    activities,
    isLoading,
    isError: activitiesQuery.isError,
    error: activitiesQuery.error,
    isFetching: activitiesQuery.isFetching || streamsFetching,
    refetch: () => void activitiesQuery.refetch(),
    overrides,
    renameRoute,
    mergeRoutes,
    removeActivity,
    setRouteCommute,
    renameActivities,
  };
}
