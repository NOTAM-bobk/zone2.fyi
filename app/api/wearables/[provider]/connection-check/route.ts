import type { NextRequest } from "next/server";
import { jsonError } from "@/lib/http";
import { googleWriteRateLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";
import { readSessionFromCookies } from "@/lib/session-server";
import {
  WEARABLE_NAME,
  parseWearableProviderId,
} from "@/lib/wearables/catalog";
import {
  ensureWearableTokens,
  getWearableConnection,
  setRefreshedWearableSession,
  wearableErrorResponse,
  wearableNoStoreJson,
} from "@/lib/wearables/session";
import { checkWearableConnection } from "@/lib/wearables/sources";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ provider: string }> };

/** Check that a wearable connection still works. Refreshes expiring tokens. */
export async function POST(request: NextRequest, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const { provider: rawProvider } = await context.params;
  const provider = parseWearableProviderId(rawProvider);
  if (!provider) {
    return jsonError(404, "not_found", "That connection does not exist.");
  }
  const name = WEARABLE_NAME[provider];
  const session = await readSessionFromCookies();
  if (!session) {
    return jsonError(401, "unauthorized", "Sign in to check your connection.");
  }
  if (session.demo) {
    return jsonError(
      403,
      "demo_read_only",
      `Demo mode is read-only. Connect your account to check ${name}.`,
    );
  }
  const connection = getWearableConnection(session, provider);
  if (!connection) {
    return jsonError(
      401,
      "reauth_required",
      `Connect ${name} in Settings first.`,
    );
  }

  const limit = googleWriteRateLimiter.check(`${provider}Check:${session.sid}`);
  if (!limit.allowed) {
    return jsonError(
      429,
      "rate_limited",
      "Too many connection checks. Wait a minute, then try again.",
      { headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  try {
    const { accessToken, refreshed } = await ensureWearableTokens(connection, {
      signal: request.signal,
    });
    await checkWearableConnection(provider, {
      accessToken,
      userId: connection.userId,
      signal: request.signal,
    });
    const response = wearableNoStoreJson({
      ok: true,
      message: `${name} is connected.`,
    });
    if (refreshed) {
      await setRefreshedWearableSession(response, session, provider, refreshed);
    }
    return response;
  } catch (error) {
    return wearableErrorResponse(provider, error);
  }
}
