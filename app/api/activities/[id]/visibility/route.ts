import type { NextRequest } from "next/server";
import {
  accountErrorResponse,
  noStoreJson,
  rateLimitResponse,
  readJsonBody,
} from "@/lib/account/route-helpers";
import {
  AccountStoreError,
  getActivityVisibility,
  isAccountStoreConfigured,
  saveActivityVisibility,
} from "@/lib/account/supabase";
import { isValidActivityId } from "@/lib/activity-id";
import {
  activityVisibilityPutSchema,
  sharedActivityPath,
  type ActivityVisibilityResponse,
} from "@/lib/activity-visibility";
import type { CoachActivityShareItem } from "@/lib/coach/rules";
import {
  isCoachStoreConfigured,
  syncCoachActivityVisibility,
} from "@/lib/coach/supabase";
import { jsonError } from "@/lib/http";
import { accountSyncLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";
import { readSessionFromCookies } from "@/lib/session-server";

type RouteContext = {
  params: Promise<{ id: string }>;
};

const NO_ACCOUNT_MESSAGE =
  "Visibility needs a zone2 account. Sign in to choose who can see this activity.";
const NOT_READY_MESSAGE =
  "Activity visibility is not set up on this deployment yet. Run supabase/migrations/20270101000000_activity_visibility.sql, then try again.";

/**
 * GET /api/activities/[id]/visibility
 * The saved visibility for one activity, or null when it still follows the
 * athlete's Settings default.
 */
export async function GET(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  if (!isValidActivityId(id)) {
    return jsonError(404, "not_found", "This activity was not found.");
  }

  const session = await readSessionFromCookies();
  if (!session) {
    return jsonError(
      401,
      "reauth_required",
      "Connect your account to choose who can see this activity.",
    );
  }

  const unavailable = (message?: string) =>
    noStoreJson({
      ok: true,
      available: false,
      visibility: null,
      sharePath: null,
      ...(message ? { message } : {}),
    } satisfies ActivityVisibilityResponse);

  if (session.demo || !session.account) return unavailable(NO_ACCOUNT_MESSAGE);
  if (!isAccountStoreConfigured()) return unavailable(NO_ACCOUNT_MESSAGE);

  try {
    const record = await getActivityVisibility(session.account.id, id);
    return noStoreJson({
      ok: true,
      available: true,
      visibility: record?.visibility ?? null,
      sharePath:
        record?.visibility === "link" && record.shareToken
          ? sharedActivityPath(record.shareToken)
          : null,
    } satisfies ActivityVisibilityResponse);
  } catch (error) {
    if (
      error instanceof AccountStoreError &&
      (error.code === "account_store_not_configured" ||
        error.code === "account_store_not_ready")
    ) {
      return unavailable(
        error.code === "account_store_not_ready"
          ? NOT_READY_MESSAGE
          : NO_ACCOUNT_MESSAGE,
      );
    }
    return accountErrorResponse(error);
  }
}

/**
 * PUT /api/activities/[id]/visibility
 * Save who can see one activity: "self" (Just me), "coach" (Me and coach), or
 * "link" (Anyone with link). Coach visibility is updated in the same request.
 */
export async function PUT(request: NextRequest, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const { id } = await context.params;
  if (!isValidActivityId(id)) {
    return jsonError(404, "not_found", "This activity was not found.");
  }

  const session = await readSessionFromCookies();
  if (!session) {
    return jsonError(
      401,
      "reauth_required",
      "Connect your account to choose who can see this activity.",
    );
  }
  if (session.demo) {
    return jsonError(
      403,
      "demo_read_only",
      "Demo mode is read-only. Connect your account to change visibility.",
    );
  }
  if (!session.account) {
    return jsonError(401, "account_required", NO_ACCOUNT_MESSAGE);
  }
  if (!isAccountStoreConfigured()) {
    return jsonError(503, "account_store_not_configured", NO_ACCOUNT_MESSAGE);
  }

  const limit = accountSyncLimiter.check(session.account.id);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  const parsedBody = await readJsonBody(request, 16_384);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = activityVisibilityPutSchema.safeParse(parsedBody.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = typeof issue?.path[0] === "string" ? issue.path[0] : undefined;
    return jsonError(
      400,
      "validation_error",
      issue?.message ?? "Check the visibility choice and try again.",
      field ? { field } : undefined,
    );
  }

  const activityName = parsed.data.activityName.trim().slice(0, 160);
  const activityDate = parsed.data.activityDate.trim().slice(0, 40);
  const summary = parsed.data.summary ?? null;

  try {
    const record = await saveActivityVisibility({
      accountId: session.account.id,
      activityId: id,
      visibility: parsed.data.visibility,
      activityName,
      activityDate,
      summary,
      units: parsed.data.units ?? "metric",
    });

    // Keep the coach calendar in step. A missing coaching table or summary
    // never blocks saving the athlete's own visibility choice.
    if (isCoachStoreConfigured()) {
      const shareItem: CoachActivityShareItem | null =
        summary && summary.startDateLocal.trim().length >= 10
          ? {
              activityId: id,
              name: activityName,
              type: summary.type?.trim().slice(0, 80) || null,
              startDateLocal: summary.startDateLocal.trim().slice(0, 40),
              distanceMeters: summary.distanceMeters ?? null,
              movingTimeSeconds: summary.movingTimeSeconds ?? null,
              averageHeartRate: summary.averageHeartRate ?? null,
              trainingLoad: summary.trainingLoad ?? null,
            }
          : null;
      try {
        await syncCoachActivityVisibility({
          athleteAccountId: session.account.id,
          activityId: id,
          visibility: parsed.data.visibility,
          activity: shareItem,
        });
      } catch {
        // The coach calendar catches up on the next calendar share.
      }
    }

    return noStoreJson({
      ok: true,
      available: true,
      visibility: record.visibility,
      sharePath:
        record.visibility === "link" && record.shareToken
          ? sharedActivityPath(record.shareToken)
          : null,
    } satisfies ActivityVisibilityResponse);
  } catch (error) {
    if (
      error instanceof AccountStoreError &&
      (error.code === "account_store_not_configured" ||
        error.code === "account_store_not_ready")
    ) {
      return jsonError(
        503,
        error.code,
        error.code === "account_store_not_ready"
          ? NOT_READY_MESSAGE
          : NO_ACCOUNT_MESSAGE,
      );
    }
    return accountErrorResponse(error);
  }
}
