"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiJson } from "@/lib/api-client";
import type {
  CommunityPlanDetail,
  CommunityPlanUpdateInput,
  MyPlan,
  MyPlanCreateInput,
  MyPlanPatchInput,
  MyPlansListResponse,
} from "@/lib/community-plans";
import { apiRetryDelay, shouldRetryApiQuery } from "@/lib/query-retry";

export const communityPlanKeys = {
  all: ["community-plans"] as const,
  myPlans: ["community-plans", "my-plans"] as const,
  library: ["community-plans", "library"] as const,
};

/** The signed-in athlete's own private plans in Planning. */
export function useMyPlans(enabled = true) {
  return useQuery<MyPlansListResponse, Error>({
    queryKey: communityPlanKeys.myPlans,
    queryFn: () => apiJson<MyPlansListResponse>("/api/planning/plans"),
    enabled,
    staleTime: 30_000,
    retry: shouldRetryApiQuery,
    retryDelay: apiRetryDelay,
  });
}

function invalidatePlans(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: communityPlanKeys.all });
}

export type CreateMyPlanResult = {
  ok: true;
  plan: MyPlan;
  communityPlan?: CommunityPlanDetail;
};

export function useCreateMyPlan() {
  const queryClient = useQueryClient();
  return useMutation<CreateMyPlanResult, Error, MyPlanCreateInput>({
    mutationFn: (input) =>
      apiJson<CreateMyPlanResult>("/api/planning/plans", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: () => invalidatePlans(queryClient),
  });
}

export function useUpdateMyPlan() {
  const queryClient = useQueryClient();
  return useMutation<
    { ok: true; plan: MyPlan },
    Error,
    { planId: string; patch: MyPlanPatchInput }
  >({
    mutationFn: ({ planId, patch }) =>
      apiJson(`/api/planning/plans/${encodeURIComponent(planId)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      }),
    onSuccess: () => invalidatePlans(queryClient),
  });
}

export function useDeleteMyPlan() {
  const queryClient = useQueryClient();
  return useMutation<{ ok: true }, Error, { planId: string }>({
    mutationFn: ({ planId }) =>
      apiJson(`/api/planning/plans/${encodeURIComponent(planId)}`, {
        method: "DELETE",
      }),
    onSuccess: () => invalidatePlans(queryClient),
  });
}

export function usePublishMyPlan() {
  const queryClient = useQueryClient();
  return useMutation<
    { ok: true; plan: CommunityPlanDetail },
    Error,
    { planId: string; authorName?: string }
  >({
    mutationFn: ({ planId, authorName }) =>
      apiJson("/api/community/plans", {
        method: "POST",
        body: JSON.stringify({
          planId,
          ...(authorName && authorName.trim().length > 0
            ? { authorName: authorName.trim() }
            : {}),
        }),
      }),
    onSuccess: () => invalidatePlans(queryClient),
  });
}

export function useUpdateCommunityPlan() {
  const queryClient = useQueryClient();
  return useMutation<
    { ok: true; plan: CommunityPlanDetail },
    Error,
    { planId: string; patch: CommunityPlanUpdateInput }
  >({
    mutationFn: ({ planId, patch }) =>
      apiJson(`/api/community/plans/${encodeURIComponent(planId)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      }),
    onSuccess: () => invalidatePlans(queryClient),
  });
}

export function useDeleteCommunityPlan() {
  const queryClient = useQueryClient();
  return useMutation<{ ok: true }, Error, { planId: string }>({
    mutationFn: ({ planId }) =>
      apiJson(`/api/community/plans/${encodeURIComponent(planId)}`, {
        method: "DELETE",
      }),
    onSuccess: () => invalidatePlans(queryClient),
  });
}
