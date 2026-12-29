import type { NextRequest } from "next/server";
import { callCorosTool } from "@/lib/coros/client";
import {
  corosErrorResponse,
  corosNoStoreJson,
  ensureCorosTokens,
  getCorosConnection,
  setRefreshedCorosSession,
} from "@/lib/coros/session";
import { jsonError } from "@/lib/http";
import { googleWriteRateLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";
import { readSessionFromCookies } from "@/lib/session-server";

export const dynamic = "force-dynamic";

/** Check that the COROS connection still works through COROS MCP. */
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
      "Demo mode is read-only. Connect your account to check COROS.",
    );
  }
  const connection = getCorosConnection(session);
  if (!connection) {
    return jsonError(
      401,
      "reauth_required",
      "Connect COROS in Settings first.",
    );
  }

  const limit = googleWriteRateLimiter.check(`corosCheck:${session.sid}`);
  if (!limit.allowed) {
    return jsonError(
      429,
      "rate_limited",
      "Too many connection checks. Wait a minute, then try again.",
      { headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  try {
    const { accessToken, refreshed } = await ensureCorosTokens(connection);
    const result = await callCorosTool(
      {
        mcpUrl: connection.mcpUrl,
        accessToken,
      },
      "queryUserInfo",
      {},
      { timeoutMs: 15_000 },
    );
    if (result.isError) {
      return jsonError(
        502,
        "upstream_error",
        "COROS did not answer like a connected account. Connect COROS again in Settings.",
      );
    }
    const response = corosNoStoreJson({
      ok: true,
      message: "COROS is connected.",
    });
    if (refreshed) {
      await setRefreshedCorosSession(response, session, refreshed);
    }
    return response;
  } catch (error) {
    return corosErrorResponse(error);
  }
}
