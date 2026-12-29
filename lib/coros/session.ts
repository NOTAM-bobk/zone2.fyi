import { NextResponse } from "next/server";
import { persistConnectionKeys } from "@/lib/account/connections";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  sessionCookieOptions,
  sessionCredentials,
  type SessionInput,
  type SessionPayload,
} from "@/lib/session";
import {
  CorosOAuthError,
  CorosTokenError,
  corosFailure,
} from "./errors";
import {
  refreshCorosToken,
  type CorosOAuthFetchOptions,
} from "./oauth";

export type CorosSession = SessionPayload & {
  corosAccessToken: string;
  corosRefreshToken: string;
  corosExpiresAt: number;
  corosConnectedAt: number;
  corosClientId: string;
  corosMcpUrl: string;
  corosTokenEndpoint: string;
};

export type CorosConnectionTokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  connectedAt: number;
  clientId: string;
  mcpUrl: string;
  tokenEndpoint: string;
  resource: string;
  revocationEndpoint: string | null;
  scope: string | null;
};

export type RefreshedCorosTokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
};

export function hasCorosAccount(
  session: SessionPayload | null | undefined,
): session is CorosSession {
  return Boolean(
    session &&
      !session.demo &&
      session.corosAccessToken &&
      session.corosRefreshToken &&
      session.corosExpiresAt &&
      session.corosConnectedAt &&
      session.corosClientId &&
      session.corosMcpUrl &&
      session.corosTokenEndpoint,
  );
}

/** Saved COROS tokens and endpoints for this session, or null. */
export function getCorosConnection(
  session: SessionPayload | null | undefined,
): CorosConnectionTokens | null {
  if (!hasCorosAccount(session)) return null;
  return {
    accessToken: session.corosAccessToken,
    refreshToken: session.corosRefreshToken,
    expiresAt: session.corosExpiresAt,
    connectedAt: session.corosConnectedAt,
    clientId: session.corosClientId,
    mcpUrl: session.corosMcpUrl,
    tokenEndpoint: session.corosTokenEndpoint,
    resource: session.corosResource ?? session.corosMcpUrl,
    revocationEndpoint: session.corosRevocationEndpoint ?? null,
    scope: session.corosScope ?? null,
  };
}

/** Refresh the access token one day before it expires. */
const REFRESH_WINDOW_SECONDS = 86_400;

const inFlightRefreshes = new Map<string, Promise<Awaited<ReturnType<typeof refreshCorosToken>>>>();

/**
 * Recent token rotations keyed by the old refresh token. COROS invalidates a
 * refresh token the moment it is used, so a request that arrives with the
 * pre-refresh cookie after another request already rotated can otherwise fail
 * and force a reconnect. Keeping the newer token set for a few minutes lets
 * that request reuse the rotation (and save the fresh cookie) instead.
 */
const ROTATION_GRACE_MS = 10 * 60 * 1_000;
const MAX_ROTATIONS = 200;
const rotatedRefreshTokens = new Map<
  string,
  { tokens: RefreshedCorosTokens; storedAt: number }
>();

function refreshKey(
  connection: Pick<CorosConnectionTokens, "tokenEndpoint" | "refreshToken">,
): string {
  return `${connection.tokenEndpoint}|${connection.refreshToken}`;
}

function rememberRotation(key: string, tokens: RefreshedCorosTokens): void {
  const now = Date.now();
  for (const [entryKey, entry] of rotatedRefreshTokens) {
    if (now - entry.storedAt > ROTATION_GRACE_MS) {
      rotatedRefreshTokens.delete(entryKey);
    }
  }
  rotatedRefreshTokens.delete(key);
  rotatedRefreshTokens.set(key, { tokens, storedAt: now });
  while (rotatedRefreshTokens.size > MAX_ROTATIONS) {
    const oldest = rotatedRefreshTokens.keys().next().value;
    if (oldest === undefined) break;
    rotatedRefreshTokens.delete(oldest);
  }
}

function recallRotation(key: string): RefreshedCorosTokens | null {
  const entry = rotatedRefreshTokens.get(key);
  if (!entry) return null;
  if (Date.now() - entry.storedAt > ROTATION_GRACE_MS) {
    rotatedRefreshTokens.delete(key);
    return null;
  }
  return entry.tokens;
}

export async function ensureCorosTokens(
  connection: CorosConnectionTokens | null,
  options: CorosOAuthFetchOptions = {},
): Promise<{ accessToken: string; refreshed: RefreshedCorosTokens | null }> {
  if (!connection) throw new CorosTokenError("unauthorized");
  const now = Math.floor(Date.now() / 1_000);
  if (connection.expiresAt - now > REFRESH_WINDOW_SECONDS) {
    return { accessToken: connection.accessToken, refreshed: null };
  }

  // COROS rotates refresh tokens, so two parallel refreshes with the same
  // token would make one of them fail. Share one in-flight request.
  const key = refreshKey(connection);
  let pending = inFlightRefreshes.get(key);
  if (!pending) {
    pending = refreshCorosToken({
      tokenEndpoint: connection.tokenEndpoint,
      refreshToken: connection.refreshToken,
      clientId: connection.clientId,
      resource: connection.resource,
      options: { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs },
    });
    inFlightRefreshes.set(key, pending);
    const cleanup = () => {
      if (inFlightRefreshes.get(key) === pending) inFlightRefreshes.delete(key);
    };
    pending.then(cleanup, cleanup);
  }

  try {
    const next = await pending;
    const rotated: RefreshedCorosTokens = {
      accessToken: next.accessToken,
      refreshToken: next.refreshToken ?? connection.refreshToken,
      expiresAt: next.expiresAt,
    };
    if (rotated.refreshToken !== connection.refreshToken) {
      rememberRotation(key, rotated);
    }
    return { accessToken: rotated.accessToken, refreshed: rotated };
  } catch (error) {
    let mapped: CorosTokenError;
    if (error instanceof CorosOAuthError) {
      switch (error.kind) {
        case "token":
          mapped = new CorosTokenError("unauthorized");
          break;
        case "rate_limited":
          mapped = new CorosTokenError("rate_limited");
          break;
        case "network":
          mapped = new CorosTokenError("network");
          break;
        case "config":
          mapped = new CorosTokenError("config");
          break;
        default:
          mapped = new CorosTokenError("upstream");
      }
    } else {
      mapped = new CorosTokenError("upstream");
    }
    // A token that COROS rejects after a rotation finished elsewhere in this
    // process is not a dead connection: reuse the rotated tokens.
    if (mapped.kind === "unauthorized") {
      const rotated = recallRotation(key);
      if (rotated) return { accessToken: rotated.accessToken, refreshed: rotated };
    }
    // Only an explicit rejection means the refresh token is no longer valid.
    // Temporary failures can still use a token that has not expired yet.
    if (connection.expiresAt > now && mapped.kind !== "unauthorized") {
      return { accessToken: connection.accessToken, refreshed: null };
    }
    throw mapped;
  }
}

function applyRefreshedCorosTokens(
  credentials: SessionInput,
  refreshed: RefreshedCorosTokens,
): SessionInput {
  return {
    ...credentials,
    corosAccessToken: refreshed.accessToken,
    corosRefreshToken: refreshed.refreshToken,
    corosExpiresAt: refreshed.expiresAt,
  };
}

/** Store rotated COROS tokens in a fresh session cookie on the response. */
export async function setRefreshedCorosSession(
  response: NextResponse,
  session: SessionPayload,
  refreshed: RefreshedCorosTokens,
): Promise<void> {
  const next = applyRefreshedCorosTokens(sessionCredentials(session), refreshed);
  try {
    await persistConnectionKeys(session, next);
    const token = await createSessionToken(next);
    response.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions());
  } catch {
    // Keep the current session if it cannot be reissued.
  }
}

/** Build a safe JSON error response for a failed COROS call. */
export function corosErrorResponse(error: unknown): NextResponse {
  const failure = corosFailure(error);
  const response = NextResponse.json(
    { error: { code: failure.code, message: failure.message } },
    { status: failure.status },
  );
  response.headers.set("Cache-Control", "no-store");
  if (failure.retryAfterSeconds !== undefined) {
    response.headers.set("Retry-After", String(failure.retryAfterSeconds));
  }
  return response;
}

export function corosNoStoreJson(payload: unknown): NextResponse {
  const response = NextResponse.json(payload);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Vary", "Cookie");
  return response;
}
