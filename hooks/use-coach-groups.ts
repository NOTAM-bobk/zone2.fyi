"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { coachKeys } from "@/hooks/use-coach";
import { apiJson } from "@/lib/api-client";
import type {
  CoachAthleteFeaturesView,
  CoachAthleteSettingsResponse,
  CoachAthleteSettingsView,
  CoachAthleteZonesView,
  CoachGroup,
  CoachGroupsResponse,
  CoachGroupSettingsView,
} from "@/lib/coach/types";
import { apiRetryDelay, shouldRetryApiQuery } from "@/lib/query-retry";

export const coachGroupKeys = {
  groups: ["coach", "groups"] as const,
  athleteSettings: ["coach", "athlete-settings"] as const,
};

function invalidateGroupViews(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: coachGroupKeys.groups });
  void queryClient.invalidateQueries({ queryKey: coachKeys.overview });
}

/** Groups owned by the signed-in coach. */
export function useCoachGroups(enabled = true) {
  return useQuery<CoachGroupsResponse, Error>({
    queryKey: coachGroupKeys.groups,
    queryFn: () => apiJson<CoachGroupsResponse>("/api/coach/groups"),
    enabled,
    staleTime: 15_000,
    retry: shouldRetryApiQuery,
    retryDelay: apiRetryDelay,
  });
}

export type CoachGroupMutationResult = {
  ok: true;
  group: CoachGroup;
  assigned: number;
};

export type CoachGroupCreateInput = {
  name: string;
  defaultCoach?: string | null;
  settings?: Partial<CoachGroupSettingsView>;
};

export function useCreateCoachGroup() {
  const queryClient = useQueryClient();
  return useMutation<CoachGroupMutationResult, Error, CoachGroupCreateInput>({
    mutationFn: (input) =>
      apiJson<CoachGroupMutationResult>("/api/coach/groups", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: () => invalidateGroupViews(queryClient),
  });
}

export type CoachGroupUpdateInput = {
  groupId: string;
  name?: string;
  defaultCoach?: string | null;
  settings?: Partial<CoachGroupSettingsView>;
};

export function useUpdateCoachGroup() {
  const queryClient = useQueryClient();
  return useMutation<CoachGroupMutationResult, Error, CoachGroupUpdateInput>({
    mutationFn: ({ groupId, ...body }) =>
      apiJson<CoachGroupMutationResult>(
        `/api/coach/groups/${encodeURIComponent(groupId)}`,
        {
          method: "PATCH",
          body: JSON.stringify(body),
        },
      ),
    onSuccess: () => invalidateGroupViews(queryClient),
  });
}

export function useDeleteCoachGroup() {
  const queryClient = useQueryClient();
  return useMutation<{ ok: true }, Error, { groupId: string }>({
    mutationFn: ({ groupId }) =>
      apiJson<{ ok: true }>(`/api/coach/groups/${encodeURIComponent(groupId)}`, {
        method: "DELETE",
      }),
    onSuccess: () => invalidateGroupViews(queryClient),
  });
}

export type CoachGroupMemberAddResult = {
  ok: true;
  athlete: { publicId: string; name: string };
  alreadyMember: boolean;
  assigned: boolean;
};

export function useAddCoachGroupMember() {
  const queryClient = useQueryClient();
  return useMutation<
    CoachGroupMemberAddResult,
    Error,
    { groupId: string; athlete: string }
  >({
    mutationFn: ({ groupId, athlete }) =>
      apiJson<CoachGroupMemberAddResult>(
        `/api/coach/groups/${encodeURIComponent(groupId)}/athletes`,
        {
          method: "POST",
          body: JSON.stringify({ athlete }),
        },
      ),
    onSuccess: () => invalidateGroupViews(queryClient),
  });
}

export function useRemoveCoachGroupMember() {
  const queryClient = useQueryClient();
  return useMutation<{ ok: true }, Error, { groupId: string; athlete: string }>({
    mutationFn: ({ groupId, athlete }) =>
      apiJson<{ ok: true }>(
        `/api/coach/groups/${encodeURIComponent(groupId)}/athletes?athlete=${encodeURIComponent(athlete)}`,
        { method: "DELETE" },
      ),
    onSuccess: () => invalidateGroupViews(queryClient),
  });
}

/** Saved custom fields, zones, and feature switches for accepted athletes. */
export function useCoachAthleteSettings(enabled = true) {
  return useQuery<CoachAthleteSettingsResponse, Error>({
    queryKey: coachGroupKeys.athleteSettings,
    queryFn: () =>
      apiJson<CoachAthleteSettingsResponse>("/api/coach/athletes/settings"),
    enabled,
    staleTime: 15_000,
    retry: shouldRetryApiQuery,
    retryDelay: apiRetryDelay,
  });
}

export type CoachBulkSettingsPatch = {
  customFields?: { key: string; value: string }[];
  zones?: CoachAthleteZonesView;
  features?: CoachAthleteFeaturesView;
};

export type CoachBulkSettingsResult = {
  ok: true;
  settings: Record<string, CoachAthleteSettingsView>;
};

export function useSaveCoachAthleteSettings() {
  const queryClient = useQueryClient();
  return useMutation<
    CoachBulkSettingsResult,
    Error,
    { athletes: string[]; settings: CoachBulkSettingsPatch }
  >({
    mutationFn: (input) =>
      apiJson<CoachBulkSettingsResult>("/api/coach/athletes/settings", {
        method: "PUT",
        body: JSON.stringify(input),
      }),
    onSuccess: (result) => {
      queryClient.setQueryData<CoachAthleteSettingsResponse>(
        coachGroupKeys.athleteSettings,
        (current) => ({
          ok: true,
          configured: current?.configured ?? true,
          settings: { ...(current?.settings ?? {}), ...result.settings },
        }),
      );
      void queryClient.invalidateQueries({
        queryKey: coachGroupKeys.athleteSettings,
      });
    },
  });
}
