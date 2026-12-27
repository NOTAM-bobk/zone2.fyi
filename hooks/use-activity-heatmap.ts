"use client";

import { useQueries } from "@tanstack/react-query";
import {
  activityStreamsQueryKey,
  fetchActivityStreams,
} from "@/hooks/use-activity-detail";
import { ApiClientError } from "@/lib/api-client";
import { getRoutePoints } from "@/lib/activity-analysis";
import type { HeatmapRoute } from "@/lib/activity-heatmap";
import { getActivityDateKey } from "@/lib/calendar";
import type { ActivityStreams, ActivitySummary } from "@/lib/intervals/types";
import { getSportGroup } from "@/lib/sports";

/** Stream requests that run at once while the map fills in routes. */
export const MAX_CONCURRENT_HEATMAP_STREAMS = 6;

const MAX_STREAM_RATE_LIMIT_RETRIES = 3;
const DEFAULT_RATE_LIMIT_WAIT_MS = 20_000;
const MAX_RATE_LIMIT_WAIT_MS = 75_000;

function rateLimitWaitMs(error: ApiClientError, attempt: number): number {
  const retryAfterMs = error.retryAfterSeconds
    ? error.retryAfterSeconds * 1_000
    : DEFAULT_RATE_LIMIT_WAIT_MS;
  const baseMs = Math.min(
    Math.max(retryAfterMs, 1_000),
    MAX_RATE_LIMIT_WAIT_MS,
  );
  // Spread the wake-up times so retries do not all hit the window at once.
  return baseMs + attempt * 250 + Math.floor(Math.random() * 250);
}

export type HeatmapRoutesResult = {
  routes: HeatmapRoute[];
  /** Activities whose stream request is still loading. */
  pending: number;
  /** Activities whose stream request failed (network or server error). */
  failed: number;
  /** Total activities the map is trying to draw. */
  total: number;
};

/* Small first-in-first-out queue so loading all activities does not open
   hundreds of stream requests at the same time. */
let activeStreams = 0;
const streamWaiters: Array<() => void> = [];

function acquireStreamSlot(): Promise<void> {
  if (activeStreams < MAX_CONCURRENT_HEATMAP_STREAMS) {
    activeStreams += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    streamWaiters.push(() => {
      activeStreams += 1;
      resolve();
    });
  });
}

function releaseStreamSlot(): void {
  activeStreams = Math.max(0, activeStreams - 1);
  const next = streamWaiters.shift();
  if (next) next();
}

async function fetchStreamsQueued(id: string): Promise<ActivityStreams | null> {
  for (let attempt = 0; ; attempt += 1) {
    await acquireStreamSlot();
    let waitMs = 0;
    try {
      return await fetchActivityStreams(id);
    } catch (error) {
      if (
        !(error instanceof ApiClientError) ||
        error.status !== 429 ||
        attempt >= MAX_STREAM_RATE_LIMIT_RETRIES
      ) {
        throw error;
      }
      waitMs = rateLimitWaitMs(error, attempt);
    } finally {
      releaseStreamSlot();
    }
    // Wait outside the queue so other requests can use the free slots.
    await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
  }
}

/**
 * Load routes for the selected activities. Streams are cached for 30 minutes,
 * missing routes (404) resolve to null, and failures do not retry so one bad
 * activity cannot hold up the map. Requests are limited to a few at a time so
 * the all-activities map loads smoothly. A large route set can exceed the
 * proxy's per-minute request limit; those 429 responses wait for Retry-After
 * outside the queue and try again.
 */
export function useHeatmapRoutes(
  activities: readonly ActivitySummary[],
): HeatmapRoutesResult {
  return useQueries({
    queries: activities.map((activity) => ({
      queryKey: activityStreamsQueryKey(activity.id),
      queryFn: () => fetchStreamsQueued(activity.id),
      staleTime: 30 * 60 * 1_000,
      retry: false,
    })),
    combine: (results): HeatmapRoutesResult => {
      const routes: HeatmapRoute[] = [];
      let pending = 0;
      let failed = 0;
      results.forEach((result, index) => {
        const activity = activities[index];
        if (!activity) return;
        if (result.isPending) pending += 1;
        if (result.isError) failed += 1;
        const points = getRoutePoints(result.data ?? null);
        if (points.length >= 2) {
          routes.push({
            activity,
            group: getSportGroup(activity.type),
            date: getActivityDateKey(activity),
            points,
          });
        }
      });
      return { routes, pending, failed, total: activities.length };
    },
  });
}
