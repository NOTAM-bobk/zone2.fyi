"use client";

import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiJson } from "@/lib/api-client";
import type {
  ActivityVisibilityListResponse,
  ActivityVisibilityPutInput,
  ActivityVisibilityResponse,
} from "@/lib/activity-visibility";
import { apiRetryDelay, shouldRetryApiQuery } from "@/lib/query-retry";

const VISIBILITY_STALE_MS = 5 * 60 * 1_000;
const LIST_STALE_MS = 60 * 1_000;

export function activityVisibilityQueryKey(activityId: string) {
  return ["activity", activityId, "visibility"] as const;
}

/** Saved visibility for one activity. Null means it follows the Settings default. */
export function useActivityVisibility(activityId: string, enabled = true) {
  return useQuery<ActivityVisibilityResponse, Error>({
    queryKey: activityVisibilityQueryKey(activityId),
    queryFn: () =>
      apiJson<ActivityVisibilityResponse>(
        `/api/activities/${encodeURIComponent(activityId)}/visibility`,
      ),
    enabled: enabled && activityId.length > 0,
    staleTime: VISIBILITY_STALE_MS,
    retry: shouldRetryApiQuery,
    retryDelay: apiRetryDelay,
  });
}

/** Save who can see one activity. */
export function useSaveActivityVisibility(activityId: string) {
  const queryClient = useQueryClient();
  return useMutation<ActivityVisibilityResponse, Error, ActivityVisibilityPutInput>({
    mutationFn: (input) =>
      apiJson<ActivityVisibilityResponse>(
        `/api/activities/${encodeURIComponent(activityId)}/visibility`,
        {
          method: "PUT",
          body: JSON.stringify(input),
        },
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(activityVisibilityQueryKey(activityId), data);
      void queryClient.invalidateQueries({
        queryKey: ["activities", "visibility"],
      });
    },
  });
}

/**
 * Saved visibility choices for several activities, keyed by activity ID.
 * Used by the calendar share so activities set to "Just me" are not sent to
 * the coach calendar.
 */
export function useActivityVisibilities(
  activityIds: readonly string[],
  enabled = true,
) {
  const idsKey = useMemo(
    () =>
      Array.from(
        new Set(
          activityIds.filter((id) => id.length > 0 && id.length <= 64),
        ),
      )
        .slice(0, 200)
        .join(","),
    [activityIds],
  );
  return useQuery<ActivityVisibilityListResponse, Error>({
    queryKey: ["activities", "visibility", idsKey],
    queryFn: () =>
      apiJson<ActivityVisibilityListResponse>(
        `/api/activities/visibility?ids=${encodeURIComponent(idsKey)}`,
      ),
    enabled: enabled && idsKey.length > 0,
    staleTime: LIST_STALE_MS,
    retry: false,
  });
}
