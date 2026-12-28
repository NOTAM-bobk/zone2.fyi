import {
  isDemoCommunityPlanId,
  type CommunityPlanDetail,
} from "@/lib/community-plans";
import {
  CommunityPlanStoreError,
  COMMUNITY_PLAN_NOT_READY_MESSAGE,
  getPublishedCommunityPlan,
  isCommunityPlanOwner,
  isCommunityPlanStoreConfigured,
} from "@/lib/community-plans/supabase";
import {
  getBuiltInCommunityPlan,
  getDemoCommunityPlan,
} from "@/lib/demo/community-plans";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type PublicPlanLookup =
  | { status: "found"; plan: CommunityPlanDetail }
  | { status: "not_found" }
  | { status: "unavailable"; message: string };

/**
 * Server-only lookup for public plan pages and routes. Demo sample plans are
 * readable by id everywhere. Stored plans are returned only while published.
 */
export async function lookupPublicCommunityPlan(
  id: string,
): Promise<PublicPlanLookup> {
  if (isDemoCommunityPlanId(id)) {
    const builtIn = getBuiltInCommunityPlan(id) ?? getDemoCommunityPlan(id);
    return builtIn
      ? { status: "found", plan: builtIn }
      : { status: "not_found" };
  }
  if (!UUID_PATTERN.test(id)) return { status: "not_found" };
  if (!isCommunityPlanStoreConfigured()) {
    return {
      status: "unavailable",
      message:
        "Community plans are not set up on this deployment yet. Check the community plans migration, then try again.",
    };
  }
  try {
    const plan = await getPublishedCommunityPlan(id);
    return plan ? { status: "found", plan } : { status: "not_found" };
  } catch (error) {
    if (
      error instanceof CommunityPlanStoreError &&
      (error.code === "community_plans_not_configured" ||
        error.code === "community_plans_not_ready")
    ) {
      return { status: "unavailable", message: COMMUNITY_PLAN_NOT_READY_MESSAGE };
    }
    throw error;
  }
}

/** True when the signed-in account owns this stored community plan. */
export async function isCommunityPlanOwnedBy(
  id: string,
  accountId: string,
): Promise<boolean> {
  if (isDemoCommunityPlanId(id) || !UUID_PATTERN.test(id)) return false;
  if (!isCommunityPlanStoreConfigured()) return false;
  try {
    return await isCommunityPlanOwner(id, accountId);
  } catch {
    return false;
  }
}
