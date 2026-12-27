"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiJson } from "@/lib/api-client";
import type {
  ActivityNotePutInput,
  ActivityNoteResponse,
} from "@/lib/activity-notes";
import type { ActivityDetail } from "@/lib/intervals/types";
import { apiRetryDelay, shouldRetryApiQuery } from "@/lib/query-retry";
import {
  activitiesAroundQueryKey,
  activityDetailQueryKey,
} from "@/hooks/use-activity-detail";

const NOTE_STALE_MS = 30 * 60 * 1_000;

export function activityNoteQueryKey(id: string) {
  return ["activity", id, "note"] as const;
}

export function useActivityNote(activityId: string) {
  return useQuery<ActivityNoteResponse, Error>({
    queryKey: activityNoteQueryKey(activityId),
    queryFn: () =>
      apiJson<ActivityNoteResponse>(
        `/api/activities/${encodeURIComponent(activityId)}/notes`,
      ),
    staleTime: NOTE_STALE_MS,
    retry: shouldRetryApiQuery,
    retryDelay: apiRetryDelay,
  });
}

/** Save the note and its visibility for one activity. */
export function useSaveActivityNote(activityId: string) {
  const queryClient = useQueryClient();
  return useMutation<ActivityNoteResponse, Error, ActivityNotePutInput>({
    mutationFn: (input) =>
      apiJson<ActivityNoteResponse>(
        `/api/activities/${encodeURIComponent(activityId)}/notes`,
        {
          method: "PUT",
          body: JSON.stringify(input),
        },
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(activityNoteQueryKey(activityId), data);
    },
  });
}

export type UpdateActivityInput = {
  name: string;
  description: string;
  /** Omitted keys leave the existing effort value unchanged. */
  rpe?: number | null;
  feel?: number | null;
  carbsUsedGrams?: number | null;
  carbsIngestedGrams?: number | null;
};

export type UpdateActivityResponse = {
  ok: true;
  name: string;
  description: string | null;
  rpe?: number | null;
  feel?: number | null;
  carbsUsedGrams?: number | null;
  carbsIngestedGrams?: number | null;
  activity?: ActivityDetail;
};

/** Rename an activity and change its description. */
export function useUpdateActivity(activityId: string) {
  const queryClient = useQueryClient();
  return useMutation<UpdateActivityResponse, Error, UpdateActivityInput>({
    mutationFn: (input) =>
      apiJson<UpdateActivityResponse>(
        `/api/intervals/activity/${encodeURIComponent(activityId)}`,
        {
          method: "PUT",
          body: JSON.stringify(input),
        },
      ),
    onSuccess: (data, input) => {
      queryClient.setQueryData<ActivityDetail>(
        activityDetailQueryKey(activityId),
        (previous) => {
          if (!previous) return previous;
          // The PUT response can be sparse, so merge only the edited fields
          // into the cached detail and keep streams-derived values.
          const returned = data.activity;
          const effort = <K extends keyof Pick<
            ActivityDetail,
            "rpe" | "feel" | "carbsUsedGrams" | "carbsIngestedGrams"
          >>(key: K) => {
            if (returned) return returned[key] ?? null;
            if (data[key] !== undefined) return data[key] ?? null;
            if (input[key] !== undefined) return input[key] ?? null;
            return previous[key];
          };
          return {
            ...previous,
            name: returned?.name ?? data.name ?? input.name,
            description: returned
              ? returned.description
              : data.description !== undefined
                ? data.description
                : input.description.trim() || null,
            rpe: effort("rpe"),
            feel: effort("feel"),
            carbsUsedGrams: effort("carbsUsedGrams"),
            carbsIngestedGrams: effort("carbsIngestedGrams"),
          };
        },
      );
      void queryClient.invalidateQueries({
        queryKey: activitiesAroundQueryKey(activityId),
      });
      void queryClient.invalidateQueries({ queryKey: ["activities"] });
    },
  });
}
