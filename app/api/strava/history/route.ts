import type { NextRequest } from "next/server";
import { loadBillingView } from "@/lib/billing/service";
import { jsonError } from "@/lib/http";
import { proxyRateLimiter } from "@/lib/security/rate-limit";
import { readSessionFromCookies } from "@/lib/session-server";
import {
  STRAVA_HISTORY_PAGE_SIZE,
  STRAVA_HISTORY_PLUS_MESSAGE,
  historyWindow,
  nextHistoryCursor,
  resolveHistoryPlan,
  stravaHistoryRangeSchema,
  type StravaHistoryPlan,
} from "@/lib/strava/history";
import { fetchStravaActivities } from "@/lib/strava/server";
import {
  ensureStravaAccessToken,
  hasStravaAccount,
  noStoreJson,
  setRefreshedStravaSession,
  stravaErrorResponse,
} from "@/lib/strava/session";

export const dynamic = "force-dynamic";

/** Parse the optional paging cursor. Returns "invalid" for bad values. */
function parseBefore(raw: string | null): number | null | "invalid" {
  if (raw === null || raw === "") return null;
  if (!/^\d{1,12}$/.test(raw)) return "invalid";
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) return "invalid";
  return value;
}

/** Plus accounts get full history; accounts without billing storage are free. */
async function historyPlanForAccount(
  accountId: string | undefined,
): Promise<StravaHistoryPlan> {
  if (!accountId) return "free";
  try {
    const view = await loadBillingView(accountId);
    return resolveHistoryPlan(view.entitlements.plus);
  } catch {
    return "free";
  }
}

/**
 * GET /api/strava/history?range=3m|all&before=<epoch>
 *
 * One page (up to 100 activities) of the athlete's Strava history, newest
 * first. Free accounts can download the last 3 months. `range=all` needs
 * Plus and returns 402 `plus_required` otherwise. Pass `page.nextBefore` as
 * `before` to fetch the next, older page until `page.done` is true.
 */
export async function GET(request: NextRequest) {
  const session = await readSessionFromCookies();
  if (!session) {
    return jsonError(401, "reauth_required", "Connect an account to continue.");
  }
  if (!hasStravaAccount(session)) {
    return jsonError(
      409,
      "strava_not_connected",
      "Connect Strava to continue.",
    );
  }

  const limit = proxyRateLimiter.check(session.sid);
  if (!limit.allowed) {
    return jsonError(
      429,
      "rate_limited",
      "Too many requests. Wait a few seconds, then try again.",
      { headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const params = request.nextUrl.searchParams;
  const parsedRange = stravaHistoryRangeSchema.safeParse(
    params.get("range") ?? "3m",
  );
  if (!parsedRange.success) {
    return jsonError(
      400,
      "validation_error",
      "Choose the last 3 months or full history.",
      { field: "range" },
    );
  }
  const before = parseBefore(params.get("before"));
  if (before === "invalid") {
    return jsonError(
      400,
      "validation_error",
      "The history cursor is not valid. Start the download again.",
      { field: "before" },
    );
  }

  const nowSeconds = Math.floor(Date.now() / 1_000);
  const plan = await historyPlanForAccount(session.account?.id);
  const window = historyWindow({ range: parsedRange.data, plan, nowSeconds });
  if (!window) {
    return jsonError(402, "plus_required", STRAVA_HISTORY_PLUS_MESSAGE);
  }

  const activityQuery = {
    after: window.after ?? undefined,
    before: before ?? undefined,
    perPage: STRAVA_HISTORY_PAGE_SIZE,
    page: 1,
  };

  try {
    const { accessToken, refreshed } = await ensureStravaAccessToken(session);
    const activities = await fetchStravaActivities(accessToken, activityQuery);
    const cursor = nextHistoryCursor({
      activities,
      pageSize: STRAVA_HISTORY_PAGE_SIZE,
      previousBefore: before,
    });
    const response = noStoreJson({
      activities,
      page: {
        fetched: activities.length,
        done: cursor.done,
        nextBefore: cursor.nextBefore,
        oldestEpoch: cursor.oldestEpoch,
      },
      meta: {
        range: parsedRange.data,
        plan,
        limited: window.limited,
        limitDays: window.limitDays,
        pageSize: STRAVA_HISTORY_PAGE_SIZE,
      },
    });
    if (refreshed) {
      await setRefreshedStravaSession(response, session, refreshed);
    }
    return response;
  } catch (error) {
    return stravaErrorResponse(error, session);
  }
}
