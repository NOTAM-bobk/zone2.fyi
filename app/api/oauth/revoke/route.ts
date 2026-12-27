import type { NextRequest } from "next/server";
import { AccountStoreError } from "@/lib/account/supabase";
import {
  oauthError,
  oauthJson,
  oauthPreflight,
  parseClientAuth,
  verifyOAuthClient,
} from "@/lib/public-api/oauth";
import {
  findOAuthClient,
  findOAuthTokenByAccessHash,
  findOAuthTokenByRefreshHash,
  revokeOAuthTokenById,
} from "@/lib/public-api/store";
import { sha256Hex } from "@/lib/public-api/tokens";
import { getClientIp, oauthFlowLimiter } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 8_192;

/**
 * POST /api/oauth/revoke
 * Revoke an access token or refresh token (RFC 7009). Unknown tokens still
 * answer 200 so a client cannot probe for valid tokens.
 */
export async function POST(request: NextRequest) {
  const limit = oauthFlowLimiter.check(getClientIp(request));
  if (!limit.allowed) {
    return oauthError(
      429,
      "too_many_requests",
      "Too many requests. Wait a minute, then try again.",
      { "Retry-After": String(limit.retryAfterSeconds) },
    );
  }
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return oauthError(400, "invalid_request", "Could not read the request.");
  }
  if (raw.length > MAX_BODY_BYTES) {
    return oauthError(400, "invalid_request", "The request is too large.");
  }
  const params = new URLSearchParams(raw);
  const credentials = parseClientAuth(request, params);
  if (!credentials) {
    return oauthError(
      401,
      "invalid_client",
      "Send the client_id and client_secret, or use HTTP Basic auth.",
      { "WWW-Authenticate": 'Basic realm="zone2.fyi"' },
    );
  }
  const token = params.get("token") ?? "";
  if (!token) {
    return oauthError(400, "invalid_request", "token is required.");
  }

  try {
    const client = await findOAuthClient(credentials.clientId);
    if (!client || !(await verifyOAuthClient(client, credentials))) {
      return oauthError(
        401,
        "invalid_client",
        "The client_id or client_secret is not valid.",
        { "WWW-Authenticate": 'Basic realm="zone2.fyi"' },
      );
    }
    const hash = await sha256Hex(token);
    const record =
      (await findOAuthTokenByAccessHash(hash)) ??
      (await findOAuthTokenByRefreshHash(hash));
    if (record && record.clientId === client.clientId && !record.revokedAt) {
      await revokeOAuthTokenById(record.id);
    }
    return oauthJson({ ok: true });
  } catch (error) {
    if (error instanceof AccountStoreError) {
      if (
        error.code === "account_store_not_configured" ||
        error.code === "account_store_not_ready"
      ) {
        return oauthError(
          503,
          "temporarily_unavailable",
          "OAuth is not ready on this server yet.",
        );
      }
    }
    return oauthError(
      500,
      "server_error",
      "Could not revoke the token. Try again in a moment.",
    );
  }
}

export function OPTIONS() {
  return oauthPreflight();
}
