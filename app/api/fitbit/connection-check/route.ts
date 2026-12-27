import type { NextRequest } from "next/server";
import {
  ensureFitbitTokens,
  fitbitErrorResponse,
  fitbitNoStoreJson,
  getFitbitConnection,
  setRefreshedFitbitSession,
} from "@/lib/fitbit/session";
import { getFitbitIdentity } from "@/lib/fitbit/server";
import { jsonError } from "@/lib/http";
import { googleWriteRateLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";
import { readSessionFromCookies } from "@/lib/session-server";

export const dynamic = "force-dynamic";

/** Check that the Fitbit connection still works through Google Health. */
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
      "Demo mode is read-only. Connect your account to check Fitbit.",
    );
  }
  const connection = getFitbitConnection(session);
  if (!connection) {
    return jsonError(
      401,
      "reauth_required",
      "Connect Fitbit in Settings first.",
    );
  }

  const limit = googleWriteRateLimiter.check(`fitbitCheck:${session.sid}`);
  if (!limit.allowed) {
    return jsonError(
      429,
      "rate_limited",
      "Too many connection checks. Wait a minute, then try again.",
      { headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  try {
    const { accessToken, refreshed } = await ensureFitbitTokens(connection, {
      signal: request.signal,
    });
    await getFitbitIdentity(accessToken, { signal: request.signal });
    const response = fitbitNoStoreJson({
      ok: true,
      message: "Fitbit is ready through Google Health.",
    });
    if (refreshed) {
      await setRefreshedFitbitSession(response, session, refreshed);
    }
    return response;
  } catch (error) {
    return fitbitErrorResponse(error);
  }
}
