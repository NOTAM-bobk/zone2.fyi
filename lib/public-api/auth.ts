import { NextResponse } from "next/server";
import { loadStoredConnectionKeys } from "@/lib/account/connections";
import {
  AccountStoreError,
  getAccountInfoById,
} from "@/lib/account/supabase";
import {
  getClientIp,
  publicApiAuthLimiter,
  publicApiRateLimiter,
} from "@/lib/security/rate-limit";
import {
  API_KEY_PREFIX,
  OAUTH_ACCESS_TOKEN_PREFIX,
  hasApiScope,
  type ApiScope,
} from "@/lib/public-api/scopes";
import {
  findApiKeyByHash,
  findOAuthTokenByAccessHash,
  touchApiKey,
  touchOAuthToken,
} from "@/lib/public-api/store";
import { sha256Hex } from "@/lib/public-api/tokens";
import type { SessionPayload } from "@/lib/session";
import { publicApiError } from "@/lib/public-api/http";

export type PublicApiPrincipal = {
  accountId: string;
  scopes: ApiScope[];
  kind: "api_key" | "oauth";
  /** Row ID of the API key or OAuth token that made the call. */
  tokenId: string;
  keyName?: string;
  clientId?: string;
  clientName?: string;
};

export type PublicApiAuthResult =
  | { ok: true; principal: PublicApiPrincipal }
  | { ok: false; response: NextResponse };

function unauthorized(
  error: "invalid_token" | "missing_token",
  message: string,
): NextResponse {
  return publicApiError(401, error, message, {
    headers: {
      "WWW-Authenticate": `Bearer realm="zone2.fyi", error="${error === "missing_token" ? "invalid_token" : error}"`,
    },
  });
}

function rateLimitResponse(retryAfterSeconds: number): NextResponse {
  return publicApiError(
    429,
    "rate_limited",
    "Too many requests. Wait a minute, then try again.",
    { headers: { "Retry-After": String(retryAfterSeconds) } },
  );
}

/**
 * Resolve the Bearer token on a public API request.
 *
 * Accepts a personal API key (z2k_...) or an OAuth access token (z2a_...).
 * Identity always comes from the token row, never from the query or body.
 */
export async function authenticatePublicApi(
  request: Request,
): Promise<PublicApiAuthResult> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+([A-Za-z0-9._~-]+)$/i.exec(header.trim());
  if (!match?.[1]) {
    return {
      ok: false,
      response: unauthorized(
        "missing_token",
        "Send a zone2 API key or OAuth access token as a Bearer token.",
      ),
    };
  }
  const token = match[1];

  const ipLimit = publicApiAuthLimiter.check(`ip:${getClientIp(request)}`);
  if (!ipLimit.allowed) {
    return { ok: false, response: rateLimitResponse(ipLimit.retryAfterSeconds) };
  }

  const isApiKey = token.startsWith(API_KEY_PREFIX);
  const isAccessToken = token.startsWith(OAUTH_ACCESS_TOKEN_PREFIX);
  if (!isApiKey && !isAccessToken) {
    return {
      ok: false,
      response: unauthorized(
        "invalid_token",
        "That token is not a zone2.fyi API key or access token.",
      ),
    };
  }

  let tokenHash: string;
  try {
    tokenHash = await sha256Hex(token);
  } catch {
    return {
      ok: false,
      response: publicApiError(
        500,
        "internal_error",
        "Something went wrong on the server. Try again.",
      ),
    };
  }

  const tokenLimit = publicApiRateLimiter.check(`token:${tokenHash.slice(0, 24)}`);
  if (!tokenLimit.allowed) {
    return { ok: false, response: rateLimitResponse(tokenLimit.retryAfterSeconds) };
  }

  try {
    if (isApiKey) {
      const key = await findApiKeyByHash(tokenHash);
      if (!key || key.revokedAt) {
        return {
          ok: false,
          response: unauthorized(
            "invalid_token",
            "That API key is not valid or was revoked. Create a new key in Settings.",
          ),
        };
      }
      void touchApiKey(key.id).catch(() => undefined);
      return {
        ok: true,
        principal: {
          accountId: key.accountId,
          scopes: key.scopes,
          kind: "api_key",
          tokenId: key.id,
          keyName: key.name,
        },
      };
    }

    const oauthToken = await findOAuthTokenByAccessHash(tokenHash);
    if (!oauthToken || oauthToken.revokedAt) {
      return {
        ok: false,
        response: unauthorized(
          "invalid_token",
          "That access token is not valid or was revoked. Request a new token.",
        ),
      };
    }
    const expiresMs = new Date(oauthToken.accessExpiresAt).getTime();
    if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
      return {
        ok: false,
        response: unauthorized(
          "invalid_token",
          "That access token expired. Refresh it with your refresh token.",
        ),
      };
    }
    void touchOAuthToken(oauthToken.id).catch(() => undefined);
    return {
      ok: true,
      principal: {
        accountId: oauthToken.accountId,
        scopes: oauthToken.scopes,
        kind: "oauth",
        tokenId: oauthToken.id,
        clientId: oauthToken.clientId,
      },
    };
  } catch (error) {
    if (error instanceof AccountStoreError) {
      if (
        error.code === "account_store_not_configured" ||
        error.code === "account_store_not_ready"
      ) {
        return {
          ok: false,
          response: publicApiError(
            503,
            "api_not_ready",
            "The public API is not ready on this server. Run the latest Supabase migration, then try again.",
          ),
        };
      }
      return {
        ok: false,
        response: publicApiError(
          502,
          "storage_error",
          "The API could not check this token. Try again in a moment.",
        ),
      };
    }
    return {
      ok: false,
      response: publicApiError(
        500,
        "internal_error",
        "Something went wrong on the server. Try again.",
      ),
    };
  }
}

/** Return a 403 response when the token lacks the scope, otherwise null. */
export function requirePublicApiScope(
  principal: PublicApiPrincipal,
  scope: ApiScope,
): NextResponse | null {
  if (hasApiScope(principal.scopes, scope)) return null;
  return publicApiError(
    403,
    "insufficient_scope",
    `This token does not have the ${scope} scope. Create a key or app connection with that scope.`,
    {
      headers: {
        "WWW-Authenticate": `Bearer realm="zone2.fyi", error="insufficient_scope", scope="${scope}"`,
      },
    },
  );
}

/**
 * Build a short-lived server session for the token's account from its saved
 * connection keys so the API can read provider data without a browser
 * cookie. Returns null when the account profile no longer exists.
 */
export async function loadPublicApiSession(
  principal: PublicApiPrincipal,
): Promise<SessionPayload | null> {
  const account = await getAccountInfoById(principal.accountId);
  if (!account) return null;
  let keys: Partial<SessionPayload> = {};
  try {
    keys = (await loadStoredConnectionKeys(principal.accountId)) ?? {};
  } catch {
    keys = {};
  }
  const now = Math.floor(Date.now() / 1_000);
  return {
    v: 1,
    sid: `api_${principal.accountId.replace(/-/g, "")}`.slice(0, 64),
    account,
    iat: now,
    exp: now + 3_600,
    ...keys,
  };
}
