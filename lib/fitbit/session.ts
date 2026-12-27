import { NextResponse } from "next/server";
import {
  persistConnectionKeys,
  type ConnectionKeys,
} from "@/lib/account/connections";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  sessionCookieOptions,
  sessionCredentials,
  type SessionInput,
  type SessionPayload,
} from "@/lib/session";
import { FitbitTokenError, fitbitFailure } from "./errors";
import { refreshFitbitToken, type FitbitTokenRequestOptions } from "./tokens";

export type FitbitSession = SessionPayload & {
  fitbitAccessToken: string;
  fitbitRefreshToken: string;
  fitbitExpiresAt: number;
  fitbitConnectedAt: number;
};

export type FitbitConnectionTokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  connectedAt: number;
  healthUserId: string | null;
  legacyUserId: string | null;
};

export type RefreshedFitbitTokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
};

export function hasFitbitAccount(
  session: SessionPayload | null | undefined,
): session is FitbitSession {
  return Boolean(
    session &&
      !session.demo &&
      session.fitbitAccessToken &&
      session.fitbitRefreshToken &&
      session.fitbitExpiresAt &&
      session.fitbitConnectedAt,
  );
}

/** Saved Fitbit tokens for this session, or null when not connected. */
export function getFitbitConnection(
  session: SessionPayload | null | undefined,
): FitbitConnectionTokens | null {
  if (!hasFitbitAccount(session)) return null;
  return {
    accessToken: session.fitbitAccessToken,
    refreshToken: session.fitbitRefreshToken,
    expiresAt: session.fitbitExpiresAt,
    connectedAt: session.fitbitConnectedAt,
    healthUserId: session.fitbitHealthUserId ?? null,
    legacyUserId: session.fitbitLegacyUserId ?? null,
  };
}

/** Build connection tokens from saved account keys (used by background sync). */
export function fitbitConnectionFromKeys(
  keys: ConnectionKeys | null | undefined,
): FitbitConnectionTokens | null {
  if (
    !keys ||
    !keys.fitbitAccessToken ||
    !keys.fitbitRefreshToken ||
    !keys.fitbitExpiresAt ||
    !keys.fitbitConnectedAt
  ) {
    return null;
  }
  return {
    accessToken: keys.fitbitAccessToken,
    refreshToken: keys.fitbitRefreshToken,
    expiresAt: keys.fitbitExpiresAt,
    connectedAt: keys.fitbitConnectedAt,
    healthUserId: keys.fitbitHealthUserId ?? null,
    legacyUserId: keys.fitbitLegacyUserId ?? null,
  };
}

/** Refresh the access token shortly before it expires. */
const REFRESH_WINDOW_SECONDS = 300;

export async function ensureFitbitTokens(
  connection: FitbitConnectionTokens | null,
  options: FitbitTokenRequestOptions = {},
): Promise<{ accessToken: string; refreshed: RefreshedFitbitTokens | null }> {
  if (!connection) throw new FitbitTokenError("unauthorized", 401);

  const now = Math.floor(Date.now() / 1_000);
  if (connection.expiresAt - now > REFRESH_WINDOW_SECONDS) {
    return { accessToken: connection.accessToken, refreshed: null };
  }
  try {
    const next = await refreshFitbitToken(connection.refreshToken, {
      fetchImpl: options.fetchImpl,
      signal: options.signal,
    });
    return {
      accessToken: next.accessToken,
      refreshed: {
        accessToken: next.accessToken,
        // Google normally returns a new refresh token; keep the old one when
        // the response only carries an access token.
        refreshToken: next.refreshToken ?? connection.refreshToken,
        expiresAt: next.expiresAt,
      },
    };
  } catch (error) {
    // Only an explicit rejection means the refresh token is no longer valid.
    // Temporary failures can still use a token that has not expired yet.
    const rejected =
      error instanceof FitbitTokenError && error.kind === "unauthorized";
    if (connection.expiresAt > now && !rejected) {
      return { accessToken: connection.accessToken, refreshed: null };
    }
    if (error instanceof FitbitTokenError) throw error;
    throw new FitbitTokenError("upstream");
  }
}

export async function ensureFitbitAccessToken(
  session: SessionPayload,
  options: FitbitTokenRequestOptions = {},
): Promise<{ accessToken: string; refreshed: RefreshedFitbitTokens | null }> {
  return ensureFitbitTokens(getFitbitConnection(session), options);
}

export function applyRefreshedFitbitTokens(
  credentials: SessionInput,
  refreshed: RefreshedFitbitTokens,
): SessionInput {
  return {
    ...credentials,
    fitbitAccessToken: refreshed.accessToken,
    fitbitRefreshToken: refreshed.refreshToken,
    fitbitExpiresAt: refreshed.expiresAt,
  };
}

/** Store rotated Fitbit tokens in a fresh session cookie on the response. */
export async function setRefreshedFitbitSession(
  response: NextResponse,
  session: SessionPayload,
  refreshed: RefreshedFitbitTokens,
): Promise<void> {
  const next = applyRefreshedFitbitTokens(sessionCredentials(session), refreshed);
  try {
    await persistConnectionKeys(session, next);
    const token = await createSessionToken(next);
    response.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions());
  } catch {
    // Keep the current session if it cannot be reissued.
  }
}

/** Build a safe JSON error response for a failed Fitbit/Google Health call. */
export function fitbitErrorResponse(error: unknown): NextResponse {
  const failure = fitbitFailure(error);
  const response = NextResponse.json(
    {
      error: {
        code: failure.code,
        message: failure.message,
        ...(failure.signupUrl ? { signupUrl: failure.signupUrl } : {}),
      },
    },
    { status: failure.status },
  );
  response.headers.set("Cache-Control", "no-store");
  if (failure.retryAfterSeconds !== undefined) {
    response.headers.set("Retry-After", String(failure.retryAfterSeconds));
  }
  return response;
}

export function fitbitNoStoreJson(payload: unknown): NextResponse {
  const response = NextResponse.json(payload);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Vary", "Cookie");
  return response;
}
