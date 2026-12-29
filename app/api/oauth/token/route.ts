import type { NextRequest } from "next/server";
import { AccountStoreError } from "@/lib/account/supabase";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  oauthError,
  oauthJson,
  oauthPreflight,
  parseClientAuth,
  parseRequestedScopes,
  verifyOAuthClient,
} from "@/lib/public-api/oauth";
import { formatScopes, parseScopeList } from "@/lib/public-api/scopes";
import {
  consumeOAuthCode,
  createOAuthTokenRecord,
  findOAuthClient,
  findOAuthCodeByHash,
  findOAuthTokenByRefreshHash,
  revokeOAuthTokensForClient,
  rotateOAuthToken,
} from "@/lib/public-api/store";
import {
  generateOpaqueToken,
  sha256Hex,
  verifyPkceS256,
} from "@/lib/public-api/tokens";
import { getClientIp, oauthFlowLimiter } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16_384;

async function readParams(request: NextRequest): Promise<URLSearchParams | null> {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return null;
  }
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return null;
  }
  if (raw.length > MAX_BODY_BYTES) return null;
  if (contentType.startsWith("application/json")) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return null;
      }
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === "string") params.set(key, value);
      }
      return params;
    } catch {
      return null;
    }
  }
  return new URLSearchParams(raw);
}

function tokenResponse(options: {
  accessToken: string;
  refreshToken: string;
  scopes: readonly string[];
}) {
  return oauthJson(
    {
      access_token: options.accessToken,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: options.refreshToken,
      scope: options.scopes.join(" "),
    },
    200,
    { Pragma: "no-cache" },
  );
}

/**
 * POST /api/oauth/token
 * Authorization code exchange (with PKCE S256) and refresh token rotation.
 */
export async function POST(request: NextRequest) {
  const limit = oauthFlowLimiter.check(getClientIp(request));
  if (!limit.allowed) {
    return oauthError(
      429,
      "too_many_requests",
      "Too many token requests. Wait a minute, then try again.",
      { "Retry-After": String(limit.retryAfterSeconds) },
    );
  }

  const params = await readParams(request);
  if (!params) {
    return oauthError(400, "invalid_request", "Could not read the token request.");
  }
  const credentials = parseClientAuth(request, params);
  if (!credentials) {
    return oauthError(
      401,
      "invalid_client",
      "Send the client_id and client_secret, or use HTTP Basic auth.",
      { "WWW-Authenticate": 'Basic realm="zone2.fyi"' },
    );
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

    const grantType = params.get("grant_type") ?? "";
    const now = Date.now();

    if (grantType === "authorization_code") {
      const code = params.get("code") ?? "";
      const redirectUri = params.get("redirect_uri") ?? "";
      const verifier = params.get("code_verifier") ?? "";
      if (!code || !redirectUri || !verifier) {
        return oauthError(
          400,
          "invalid_request",
          "code, redirect_uri, and code_verifier are required.",
        );
      }
      const record = await findOAuthCodeByHash(await sha256Hex(code));
      if (
        !record ||
        record.usedAt ||
        record.clientId !== client.clientId ||
        record.redirectUri !== redirectUri ||
        new Date(record.expiresAt).getTime() <= now ||
        !(await verifyPkceS256(verifier, record.codeChallenge))
      ) {
        return oauthError(
          400,
          "invalid_grant",
          "The authorization code is not valid, was already used, or expired.",
        );
      }
      if (!(await consumeOAuthCode(record.id))) {
        return oauthError(
          400,
          "invalid_grant",
          "The authorization code is not valid, was already used, or expired.",
        );
      }
      await revokeOAuthTokensForClient(record.accountId, client.clientId);

      const access = await generateOpaqueToken("z2a", 32);
      const refresh = await generateOpaqueToken("z2r", 32);
      await createOAuthTokenRecord({
        clientId: client.clientId,
        accountId: record.accountId,
        scopes: record.scopes,
        accessTokenHash: access.hash,
        refreshTokenHash: refresh.hash,
        accessExpiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1_000).toISOString(),
        refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1_000).toISOString(),
      });
      return tokenResponse({
        accessToken: access.token,
        refreshToken: refresh.token,
        scopes: record.scopes,
      });
    }

    if (grantType === "refresh_token") {
      const refreshToken = params.get("refresh_token") ?? "";
      if (!refreshToken) {
        return oauthError(400, "invalid_request", "refresh_token is required.");
      }
      const refreshHash = await sha256Hex(refreshToken);
      const record = await findOAuthTokenByRefreshHash(refreshHash);
      if (
        !record ||
        record.revokedAt ||
        record.clientId !== client.clientId ||
        new Date(record.refreshExpiresAt).getTime() <= now
      ) {
        return oauthError(
          400,
          "invalid_grant",
          "The refresh token is not valid, was revoked, or expired.",
        );
      }
      let scopes = record.scopes;
      const requested = params.get("scope");
      if (requested) {
        const narrowed = parseRequestedScopes(requested);
        if (
          !narrowed ||
          narrowed.some((scope) => !record.scopes.includes(scope))
        ) {
          return oauthError(
            400,
            "invalid_scope",
            "The requested scope is wider than the original grant.",
          );
        }
        scopes = narrowed;
      }

      const access = await generateOpaqueToken("z2a", 32);
      const refresh = await generateOpaqueToken("z2r", 32);
      const rotated = await rotateOAuthToken(record.id, refreshHash, {
        scopes,
        accessTokenHash: access.hash,
        refreshTokenHash: refresh.hash,
        accessExpiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1_000).toISOString(),
        refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1_000).toISOString(),
      });
      if (!rotated) {
        return oauthError(
          400,
          "invalid_grant",
          "The refresh token is not valid, was revoked, or expired.",
        );
      }
      return tokenResponse({
        accessToken: access.token,
        refreshToken: refresh.token,
        scopes: parseScopeList(formatScopes(scopes)),
      });
    }

    return oauthError(
      400,
      "unsupported_grant_type",
      "Use grant_type=authorization_code or refresh_token.",
    );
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
      "Could not issue a token. Try again in a moment.",
    );
  }
}

export function OPTIONS() {
  return oauthPreflight();
}
