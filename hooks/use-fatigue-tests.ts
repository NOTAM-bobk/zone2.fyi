"use client";

import { useMemo } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useActivitiesRange } from "@/hooks/use-activities";
import {
  activityStreamsQueryKey,
  fetchActivityStreams,
} from "@/hooks/use-activity-detail";
import { useTodayKey } from "@/hooks/use-today-key";
import { addDays } from "@/lib/date-keys";
import {
  FATIGUE_HISTORY_DAYS,
  FATIGUE_MAX_ACTIVITIES,
  buildTestSeries,
  detectSteadyEfforts,
  isFatigueTestCandidate,
  type FatigueTestSeries,
  type SteadyEffort,
} from "@/lib/fatigue-tests";
import type { ActivityStreams, ActivitySummary } from "@/lib/intervals/types";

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
 * Load up to six months of runs and rides, read their streams (cached by
 * TanStack Query so opening an activity does not fetch them again), find
 * steady efforts at test lengths, and group them into fatigue test series.
 */
export function useFatigueTests() {
  const todayKey = useTodayKey();
  const queryClient = useQueryClient();
  const range = useMemo(
    () =>
      todayKey
        ? { from: addDays(todayKey, -(FATIGUE_HISTORY_DAYS - 1)), to: todayKey }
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
      if (!isFatigueTestCandidate(activity)) continue;
      byId.set(activity.id, activity);
    }
    return sortNewestFirst([...byId.values()]).slice(
      0,
      FATIGUE_MAX_ACTIVITIES,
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

  // Stream data lives in the query cache; this key changes whenever a stream
  // arrives, so detection recomputes only when new data lands.
  const streamKey = candidates
    .map((activity, index) => {
      const query = streamQueries[index];
      return `${activity.id}:${query?.status ?? "none"}:${query?.dataUpdatedAt ?? 0}`;
    })
    .join("|");

  const efforts = useMemo<SteadyEffort[]>(() => {
    void streamKey;
    const found: SteadyEffort[] = [];
    for (const activity of candidates) {
      const streams =
        queryClient.getQueryData<ActivityStreams | null>(
          activityStreamsQueryKey(activity.id),
        ) ?? null;
      if (!streams) continue;
      const detected = detectSteadyEfforts(
        {
          id: activity.id,
          name: activity.name,
          type: activity.type,
          startDateLocal: activity.startDateLocal,
          startDate: activity.startDate,
          rpe: activity.rpe ?? null,
        },
        streams,
      );
      found.push(...detected);
    }
    return found;
  }, [candidates, queryClient, streamKey]);

  const series = useMemo<FatigueTestSeries[]>(
    () => buildTestSeries(efforts),
    [efforts],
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
    series,
    activities,
    candidateCount: candidates.length,
    isLoading,
    isError: activitiesQuery.isError,
    error: activitiesQuery.error,
    isFetching: activitiesQuery.isFetching || streamsFetching,
    refetch: () => void activitiesQuery.refetch(),
  };
}
