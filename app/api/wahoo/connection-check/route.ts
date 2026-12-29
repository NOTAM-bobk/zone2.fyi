import type { NextRequest } from "next/server";
import {
  ensureWahooTokens,
  getWahooConnection,
  setRefreshedWahooSession,
  wahooErrorResponse,
  wahooNoStoreJson,
} from "@/lib/wahoo/session";
import { getWahooUser } from "@/lib/wahoo/server";
import { jsonError } from "@/lib/http";
import { googleWriteRateLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";
import { readSessionFromCookies } from "@/lib/session-server";

export const dynamic = "force-dynamic";

/** Check that the Wahoo connection still works. Refreshes expiring tokens. */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const session = await readSessionFromCookies();
  if (!session) {
    return jsonError(401, "unauthorized", "Sign in to check your connection.");
  }
  if (session.demo) {
    return jsonError(
      403,
      "demo_read_only",
      "Demo mode is read-only. Connect your account to check Wahoo.",
    );
  }
  const connection = getWahooConnection(session);
  if (!connection) {
    return jsonError(
      401,
      "reauth_required",
      "Connect Wahoo in Settings first.",
    );
  }

  const limit = googleWriteRateLimiter.check(`wahooCheck:${session.sid}`);
  if (!limit.allowed) {
    return jsonError(
      429,
      "rate_limited",
      "Too many connection checks. Wait a minute, then try again.",
      { headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  try {
    const { accessToken, refreshed } = await ensureWahooTokens(connection, {
      signal: request.signal,
    });
    await getWahooUser({ accessToken, signal: request.signal });
    const response = wahooNoStoreJson({
      ok: true,
      message: "Wahoo is ready.",
    });
    if (refreshed) {
      await setRefreshedWahooSession(response, session, refreshed);
    }
    return response;
  } catch (error) {
    return wahooErrorResponse(error);
  }
}
