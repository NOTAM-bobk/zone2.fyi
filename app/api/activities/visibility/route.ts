import type { NextRequest } from "next/server";
import {
  accountErrorResponse,
  noStoreJson,
} from "@/lib/account/route-helpers";
import {
  AccountStoreError,
  isAccountStoreConfigured,
  listActivityVisibilities,
} from "@/lib/account/supabase";
import { isValidActivityId } from "@/lib/activity-id";
import type {
  ActivityVisibility,
  ActivityVisibilityListResponse,
} from "@/lib/activity-visibility";
import { jsonError } from "@/lib/http";
import { appReadRateLimiter } from "@/lib/security/rate-limit";
import { readSessionFromCookies } from "@/lib/session-server";

/**
 * GET /api/activities/visibility?ids=id1,id2
 * Saved visibility choices for several activities at once. The calendar's
 * coach share checks this so activities set to "Just me" are not sent.
 */
export async function GET(request: NextRequest) {
  const session = await readSessionFromCookies();
  if (!session) {
    return jsonError(
      401,
      "reauth_required",
      "Connect your account to read activity visibility.",
    );
  }
  const limit = appReadRateLimiter.check(session.sid);
  if (!limit.allowed) {
    return jsonError(
      429,
      "rate_limited",
      "Too many requests. Wait a minute, then try again.",
      { headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const unavailable = () =>
    noStoreJson({
      ok: true,
      available: false,
      visibilities: {},
    } satisfies ActivityVisibilityListResponse);

  if (session.demo || !session.account) return unavailable();
  if (!isAccountStoreConfigured()) return unavailable();

  const raw = request.nextUrl.searchParams.get("ids") ?? "";
  const ids = Array.from(
    new Set(
      raw
        .split(",")
        .map((value) => value.trim())
        .filter((value) => isValidActivityId(value)),
    ),
  ).slice(0, 200);
  if (ids.length === 0) {
    return noStoreJson({
      ok: true,
      available: true,
      visibilities: {},
    } satisfies ActivityVisibilityListResponse);
  }

  try {
    const records = await listActivityVisibilities(session.account.id, ids);
    const visibilities: Record<string, ActivityVisibility> = {};
    for (const [activityId, record] of records) {
      visibilities[activityId] = record.visibility;
    }
    return noStoreJson({
      ok: true,
      available: true,
      visibilities,
    } satisfies ActivityVisibilityListResponse);
  } catch (error) {
    if (
      error instanceof AccountStoreError &&
      (error.code === "account_store_not_configured" ||
        error.code === "account_store_not_ready")
    ) {
      return unavailable();
    }
    return accountErrorResponse(error);
  }
}
