import type { NextRequest } from "next/server";
import {
  noStoreJson,
  rateLimitResponse,
  readAccountSession,
  readJsonBody,
} from "@/lib/account/route-helpers";
import {
  communityPlanUpdateSchema,
  type CommunityPlanDetailResponse,
} from "@/lib/community-plans";
import {
  communityPlanErrorResponse,
  communityPlanValidationFailure,
} from "@/lib/community-plans/route-helpers";
import { lookupPublicCommunityPlan } from "@/lib/community-plans/server";
import {
  CommunityPlanStoreError,
  deleteCommunityPlan,
  isCommunityPlanStoreConfigured,
  updateCommunityPlan,
} from "@/lib/community-plans/supabase";
import { jsonError } from "@/lib/http";
import {
  communityPlanPublishLimiter,
  planningPlanWriteLimiter,
} from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";

type RouteContext = { params: Promise<{ id: string }> };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * GET /api/community/plans/[id]
 * Public detail for one published plan. Unpublished and unknown plans 404.
 */
export async function GET(_request: NextRequest, context: RouteContext) {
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
    return noStoreJson({
      ok: true,
      plan: lookup.plan,
    } satisfies CommunityPlanDetailResponse);
  } catch (error) {
    return communityPlanErrorResponse(error);
  }
}

/**
 * PATCH /api/community/plans/[id]
 * Owner edit of the public details, or unpublish / republish. The owner's
 * private plan is never changed here.
 */
export async function PATCH(request: NextRequest, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const { id } = await context.params;
  if (!UUID_PATTERN.test(id)) {
    return jsonError(404, "not_found", "That published plan was not found.");
  }
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to edit a published plan.",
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

  const writeLimit = planningPlanWriteLimiter.check(session.account.id);
  if (!writeLimit.allowed) return rateLimitResponse(writeLimit.retryAfterSeconds);

  const parsedBody = await readJsonBody(request, 64_000);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = communityPlanUpdateSchema.safeParse(parsedBody.body);
  if (!parsed.success) return communityPlanValidationFailure(parsed.error);
  if (Object.keys(parsed.data).length === 0) {
    return jsonError(
      400,
      "validation_error",
      "Send at least one change to save.",
    );
  }
  if (parsed.data.published === true) {
    const publishLimit = communityPlanPublishLimiter.check(session.account.id);
    if (!publishLimit.allowed) {
      return rateLimitResponse(publishLimit.retryAfterSeconds);
    }
  }

  try {
    const plan = await updateCommunityPlan({
      accountId: session.account.id,
      planId: id,
      patch: parsed.data,
    });
    return noStoreJson({ ok: true, plan });
  } catch (error) {
    return communityPlanErrorResponse(error);
  }
}

/**
 * DELETE /api/community/plans/[id]
 * Owner delete of a published (or unpublished) community plan. Private plans
 * and copies other athletes made stay untouched.
 */
export async function DELETE(request: NextRequest, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const { id } = await context.params;
  if (!UUID_PATTERN.test(id)) {
    return jsonError(404, "not_found", "That published plan was not found.");
  }
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to delete a published plan.",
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
  const limit = planningPlanWriteLimiter.check(session.account.id);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  try {
    await deleteCommunityPlan({
      accountId: session.account.id,
      planId: id,
    });
    return noStoreJson({ ok: true });
  } catch (error) {
    return communityPlanErrorResponse(error);
  }
}
