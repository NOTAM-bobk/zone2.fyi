import type { NextRequest } from "next/server";
import {
  noStoreJson,
  rateLimitResponse,
  readAccountSession,
  readJsonBody,
} from "@/lib/account/route-helpers";
import { myPlanPatchSchema } from "@/lib/community-plans";
import {
  communityPlanErrorResponse,
  communityPlanValidationFailure,
} from "@/lib/community-plans/route-helpers";
import {
  CommunityPlanStoreError,
  deleteMyPlan,
  isCommunityPlanStoreConfigured,
  updateMyPlan,
} from "@/lib/community-plans/supabase";
import { jsonError } from "@/lib/http";
import { planningPlanWriteLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";

type RouteContext = { params: Promise<{ id: string }> };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * PATCH /api/planning/plans/[id]
 * Edit one of the athlete's own private plans. Editing a copy never changes
 * the community plan it came from.
 */
export async function PATCH(request: NextRequest, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const { id } = await context.params;
  if (!UUID_PATTERN.test(id)) {
    return jsonError(404, "not_found", "That plan was not found.");
  }
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to edit a plan.",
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

  const parsedBody = await readJsonBody(request, 64_000);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = myPlanPatchSchema.safeParse(parsedBody.body);
  if (!parsed.success) return communityPlanValidationFailure(parsed.error);
  if (Object.keys(parsed.data).length === 0) {
    return jsonError(
      400,
      "validation_error",
      "Send at least one change to save.",
    );
  }

  try {
    const plan = await updateMyPlan({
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
 * DELETE /api/planning/plans/[id]
 * Delete one of the athlete's own private plans. A published community plan
 * linked to it stays in the library until it is unpublished or deleted there.
 */
export async function DELETE(request: NextRequest, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const { id } = await context.params;
  if (!UUID_PATTERN.test(id)) {
    return jsonError(404, "not_found", "That plan was not found.");
  }
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to delete a plan.",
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
    await deleteMyPlan({
      accountId: session.account.id,
      planId: id,
    });
    return noStoreJson({ ok: true });
  } catch (error) {
    return communityPlanErrorResponse(error);
  }
}
