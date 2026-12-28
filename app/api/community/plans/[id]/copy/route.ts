import type { NextRequest } from "next/server";
import {
  noStoreJson,
  rateLimitResponse,
  readAccountSession,
} from "@/lib/account/route-helpers";
import { communityPlanErrorResponse } from "@/lib/community-plans/route-helpers";
import { lookupPublicCommunityPlan } from "@/lib/community-plans/server";
import {
  CommunityPlanStoreError,
  copyCommunityPlan,
  isCommunityPlanStoreConfigured,
} from "@/lib/community-plans/supabase";
import { jsonError } from "@/lib/http";
import { communityPlanCopyLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * POST /api/community/plans/[id]/copy
 * Save a private copy of a published plan into the signed-in athlete's own
 * Planning. The copy keeps the original plan and author for credit and can be
 * edited freely without changing the community plan.
 */
export async function POST(request: NextRequest, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to copy this plan to your own Planning.",
    );
  }
  if (!isCommunityPlanStoreConfigured()) {
    return communityPlanErrorResponse(
      new CommunityPlanStoreError(
        503,
        "community_plans_not_configured",
        "Community plans need shared storage on this deployment.",
      ),
    );
  }

  const limit = communityPlanCopyLimiter.check(session.account.id);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  const { id } = await context.params;
  try {
    const lookup = await lookupPublicCommunityPlan(id);
    if (lookup.status === "not_found") {
      return jsonError(
        404,
        "not_found",
        "This plan was not found or is no longer published.",
      );
    }
    if (lookup.status === "unavailable") {
      return jsonError(503, "community_plans_not_ready", lookup.message);
    }
    const { plan, copyCount } = await copyCommunityPlan({
      accountId: session.account.id,
      source: lookup.plan,
    });
    return noStoreJson({ ok: true, plan, copyCount });
  } catch (error) {
    return communityPlanErrorResponse(error);
  }
}
