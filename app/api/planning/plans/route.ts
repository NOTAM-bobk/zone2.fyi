import type { NextRequest } from "next/server";
import { publicDisplayName } from "@/lib/account/rules";
import {
  noStoreJson,
  rateLimitResponse,
  readAccountSession,
  readJsonBody,
} from "@/lib/account/route-helpers";
import {
  myPlanCreateSchema,
  type MyPlansListResponse,
} from "@/lib/community-plans";
import {
  communityPlanErrorResponse,
  communityPlanValidationFailure,
} from "@/lib/community-plans/route-helpers";
import {
  CommunityPlanStoreError,
  COMMUNITY_PLAN_NOT_READY_MESSAGE,
  createMyPlan,
  isCommunityPlanStoreConfigured,
  listMyPlans,
} from "@/lib/community-plans/supabase";
import { jsonError } from "@/lib/http";
import {
  communityPlanPublishLimiter,
  planningPlanWriteLimiter,
} from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";
import { readSessionFromCookies } from "@/lib/session-server";

/**
 * GET /api/planning/plans
 * The signed-in athlete's own private plans. Each plan notes whether it is
 * published to the community library and where it was copied from.
 */
export async function GET() {
  const session = await readSessionFromCookies();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to see your plans.",
    );
  }
  if (session.demo) {
    return noStoreJson({
      ok: true,
      configured: true,
      demo: true,
      plans: [],
    } satisfies MyPlansListResponse);
  }
  if (!session.account) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to see your plans.",
    );
  }
  if (!isCommunityPlanStoreConfigured()) {
    return noStoreJson({
      ok: true,
      configured: false,
      demo: false,
      plans: [],
    } satisfies MyPlansListResponse);
  }

  try {
    const plans = await listMyPlans(session.account.id);
    return noStoreJson({
      ok: true,
      configured: true,
      demo: false,
      plans,
    } satisfies MyPlansListResponse);
  } catch (error) {
    if (
      error instanceof CommunityPlanStoreError &&
      (error.code === "community_plans_not_configured" ||
        error.code === "community_plans_not_ready")
    ) {
      return noStoreJson({
        ok: true,
        configured: false,
        demo: false,
        plans: [],
        message: COMMUNITY_PLAN_NOT_READY_MESSAGE,
      } satisfies MyPlansListResponse);
    }
    return communityPlanErrorResponse(error);
  }
}

/**
 * POST /api/planning/plans
 * Save a private plan, and optionally publish it to the community library in
 * the same request. Demo sessions are read-only.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to save a plan.",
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

  const parsedBody = await readJsonBody(request, 64_000);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = myPlanCreateSchema.safeParse(parsedBody.body);
  if (!parsed.success) return communityPlanValidationFailure(parsed.error);

  const limit = parsed.data.publish
    ? communityPlanPublishLimiter.check(session.account.id)
    : planningPlanWriteLimiter.check(session.account.id);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  const authorName =
    parsed.data.authorName && parsed.data.authorName.trim().length > 0
      ? parsed.data.authorName
      : publicDisplayName(session.account.displayName);

  try {
    const { plan, communityPlan } = await createMyPlan({
      accountId: session.account.id,
      content: {
        title: parsed.data.title,
        description: parsed.data.description,
        sport: parsed.data.sport,
        goalType: parsed.data.goalType,
        weeks: parsed.data.weeks,
        sessionsPerWeek: parsed.data.sessionsPerWeek,
        level: parsed.data.level,
        tags: parsed.data.tags,
        structure: parsed.data.structure,
      },
      publish: parsed.data.publish,
      authorName,
    });
    return noStoreJson({
      ok: true,
      plan,
      ...(communityPlan ? { communityPlan } : {}),
    });
  } catch (error) {
    return communityPlanErrorResponse(error);
  }
}
