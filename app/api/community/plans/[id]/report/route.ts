import type { NextRequest } from "next/server";
import {
  noStoreJson,
  rateLimitResponse,
  readJsonBody,
} from "@/lib/account/route-helpers";
import { communityPlanReportSchema } from "@/lib/community-plans";
import {
  communityPlanErrorResponse,
  communityPlanValidationFailure,
} from "@/lib/community-plans/route-helpers";
import { lookupPublicCommunityPlan } from "@/lib/community-plans/server";
import {
  CommunityPlanStoreError,
  isCommunityPlanStoreConfigured,
  saveCommunityPlanReport,
} from "@/lib/community-plans/supabase";
import { jsonError } from "@/lib/http";
import {
  communityPlanReportLimiter,
  getClientIp,
} from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";
import { readSessionFromCookies } from "@/lib/session-server";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * POST /api/community/plans/[id]/report
 * Flag a public plan for spam or inappropriate content. Visitors do not need
 * an account. The flag is saved for review; nothing changes on the public page.
 */
export async function POST(request: NextRequest, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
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

  const limit = communityPlanReportLimiter.check(getClientIp(request));
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  const parsedBody = await readJsonBody(request, 4_096);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = communityPlanReportSchema.safeParse(parsedBody.body);
  if (!parsed.success) return communityPlanValidationFailure(parsed.error);

  const { id } = await context.params;
  const session = await readSessionFromCookies();
  const reporterAccountId =
    session && session.demo !== true && session.account
      ? session.account.id
      : null;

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
    await saveCommunityPlanReport({
      planRef: lookup.plan.id,
      planTitle: lookup.plan.title,
      reason: parsed.data.reason,
      details: parsed.data.details ?? "",
      reporterAccountId,
    });
    return noStoreJson({ ok: true });
  } catch (error) {
    return communityPlanErrorResponse(error);
  }
}
