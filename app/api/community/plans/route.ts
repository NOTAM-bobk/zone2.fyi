import type { NextRequest } from "next/server";
import { publicDisplayName } from "@/lib/account/rules";
import {
  noStoreJson,
  rateLimitResponse,
  readJsonBody,
} from "@/lib/account/route-helpers";
import {
  communityPlanPublishSchema,
  communityPlanQuerySchema,
  filterAndSortCommunityPlans,
  toCommunityPlanSummary,
  type CommunityPlansListResponse,
} from "@/lib/community-plans";
import {
  COMMUNITY_PLAN_READ_ONLY_MESSAGE,
  communityPlanErrorResponse,
  communityPlanValidationFailure,
} from "@/lib/community-plans/route-helpers";
import {
  CommunityPlanStoreError,
  COMMUNITY_PLAN_NOT_READY_MESSAGE,
  isCommunityPlanStoreConfigured,
  listPublicCommunityPlans,
  publishMyPlan,
} from "@/lib/community-plans/supabase";
import {
  BUILT_IN_COMMUNITY_PLANS,
  DEMO_COMMUNITY_PLANS,
} from "@/lib/demo/community-plans";
import { jsonError } from "@/lib/http";
import { communityPlanPublishLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";
import { readSessionFromCookies } from "@/lib/session-server";

/**
 * GET /api/community/plans
 * Public library of published community plans. Search by title and filter by
 * sport, goal, weeks, and level. Demo sessions and deployments without shared
 * storage get the built-in sample plans.
 */
export async function GET(request: NextRequest) {
  const params: Record<string, string> = {};
  for (const key of ["q", "sport", "goal", "weeks", "level", "sort"]) {
    const value = request.nextUrl.searchParams.get(key);
    if (value !== null) params[key] = value;
  }
  const parsed = communityPlanQuerySchema.safeParse(params);
  if (!parsed.success) {
    return communityPlanValidationFailure(parsed.error);
  }
  const query = parsed.data;
  const session = await readSessionFromCookies();
  const demo = session?.demo === true;

  if (demo || !isCommunityPlanStoreConfigured()) {
    const plans = filterAndSortCommunityPlans(
      [...DEMO_COMMUNITY_PLANS, ...BUILT_IN_COMMUNITY_PLANS],
      query,
    ).map(toCommunityPlanSummary);
    return noStoreJson({
      ok: true,
      configured: isCommunityPlanStoreConfigured(),
      demo: true,
      plans,
    } satisfies CommunityPlansListResponse);
  }

  try {
    const plans = await listPublicCommunityPlans(query);
    return noStoreJson({
      ok: true,
      configured: true,
      demo: false,
      plans,
    } satisfies CommunityPlansListResponse);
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
        plans: filterAndSortCommunityPlans(BUILT_IN_COMMUNITY_PLANS, query).map(
          toCommunityPlanSummary,
        ),
        message: COMMUNITY_PLAN_NOT_READY_MESSAGE,
      } satisfies CommunityPlansListResponse);
    }
    return communityPlanErrorResponse(error);
  }
}

/**
 * POST /api/community/plans
 * Publish one of the signed-in athlete's own plans (or republish an
 * unpublished one) with an optional public display name.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const session = await readSessionFromCookies();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to publish a plan.",
    );
  }
  if (session.demo) {
    return jsonError(403, "demo_read_only", COMMUNITY_PLAN_READ_ONLY_MESSAGE);
  }
  if (!session.account) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to publish a plan.",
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

  const limit = communityPlanPublishLimiter.check(session.account.id);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  const parsedBody = await readJsonBody(request, 4_096);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = communityPlanPublishSchema.safeParse(parsedBody.body);
  if (!parsed.success) return communityPlanValidationFailure(parsed.error);

  const authorName =
    parsed.data.authorName && parsed.data.authorName.trim().length > 0
      ? parsed.data.authorName
      : publicDisplayName(session.account.displayName);

  try {
    const plan = await publishMyPlan({
      accountId: session.account.id,
      planId: parsed.data.planId,
      authorName,
    });
    return noStoreJson({ ok: true, plan });
  } catch (error) {
    return communityPlanErrorResponse(error);
  }
}
