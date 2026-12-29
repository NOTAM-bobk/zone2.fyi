import type { NextRequest } from "next/server";
import {
  noStoreJson,
  rateLimitResponse,
  readJsonBody,
} from "@/lib/account/route-helpers";
import { getActivityMeta, saveActivityMeta } from "@/lib/account/supabase";
import { isValidActivityId } from "@/lib/activity-id";
import { hasCorosAccount } from "@/lib/coros/session";
import { hasFitbitAccount } from "@/lib/fitbit/session";
import { jsonError } from "@/lib/http";
import { intervalsWrite } from "@/lib/intervals/server";
import {
  ROUTE_RULES_MAX_ACTIVITIES,
  buildRouteRulePatch,
  hasRouteRuleChange,
  routeRulesApplySchema,
  type RouteRulesApplyResponse,
  type RouteRulesFailure,
} from "@/lib/route-rules";
import { eventWriteRateLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";
import { readSessionFromCookies } from "@/lib/session-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function failureMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim().slice(0, 200);
  }
  return "The provider did not accept this change.";
}

/**
 * Apply route rules to activities: rename them and/or flag them as commutes.
 * Writes only the fields that change, so notes and other fields stay intact.
 * Strava activities cannot be changed through its API; intervals.icu reports
 * those as per-activity failures.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const session = await readSessionFromCookies();
  if (!session) {
    return jsonError(401, "reauth_required", "Connect an account to continue.");
  }
  if (session.demo) {
    return jsonError(403, "demo_read_only", "Demo mode is read-only.");
  }
  const limit = eventWriteRateLimiter.check(session.sid);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  const parsedBody = await readJsonBody(request, 8_192);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = routeRulesApplySchema.safeParse(parsedBody.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field =
      typeof issue?.path[0] === "string" ? issue.path[0] : undefined;
    return jsonError(
      400,
      "validation_error",
      issue?.message ?? "Check the request and try again.",
      field ? { field } : undefined,
    );
  }

  const activityIds = [...new Set(parsed.data.activityIds)].slice(
    0,
    ROUTE_RULES_MAX_ACTIVITIES,
  );
  if (activityIds.length === 0 || activityIds.some((id) => !isValidActivityId(id))) {
    return jsonError(
      400,
      "validation_error",
      "One or more activity ids are not valid.",
      { field: "activityIds" },
    );
  }
  const patch = buildRouteRulePatch(parsed.data);
  if (!hasRouteRuleChange(patch)) {
    return jsonError(
      400,
      "validation_error",
      "Ask for a new name or a commute flag.",
    );
  }

  const updated: string[] = [];
  const failed: RouteRulesFailure[] = [];

  if (session.apiKey && session.athleteId) {
    for (const activityId of activityIds) {
      try {
        await intervalsWrite(
          "PUT",
          `/activity/${encodeURIComponent(activityId)}`,
          session.apiKey,
          { body: patch },
        );
        updated.push(activityId);
      } catch (error) {
        failed.push({ activityId, message: failureMessage(error) });
      }
    }
    const payload: RouteRulesApplyResponse = { ok: true, updated, failed };
    return noStoreJson(payload);
  }

  const account = session.account;
  const hasAccountProvider =
    Boolean(session.garminApiKey) ||
    hasFitbitAccount(session) ||
    hasCorosAccount(session);
  if (account && hasAccountProvider) {
    if (patch.name === undefined) {
      return jsonError(
        400,
        "validation_error",
        "Garmin, Fitbit, and COROS activities cannot get a commute flag. Rename them instead.",
      );
    }
    for (const activityId of activityIds) {
      try {
        const existing = await getActivityMeta(account.id, activityId).catch(
          () => null,
        );
        await saveActivityMeta({
          accountId: account.id,
          activityId,
          title: patch.name,
          description: existing?.description ?? null,
        });
        updated.push(activityId);
      } catch (error) {
        failed.push({ activityId, message: failureMessage(error) });
      }
    }
    const payload: RouteRulesApplyResponse = { ok: true, updated, failed };
    return noStoreJson(payload);
  }

  return jsonError(
    409,
    "provider_not_connected",
    "Connect intervals.icu, Garmin, Fitbit, or COROS to rename activities or flag commutes.",
  );
}
