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
import { WahooTokenError, wahooFailure } from "./errors";
import { refreshWahooToken, type WahooTokenRequestOptions } from "./tokens";

export type WahooSession = SessionPayload & {
  wahooAccessToken: string;
  wahooRefreshToken: string;
  wahooExpiresAt: number;
  wahooConnectedAt: number;
  wahooUserId: string;
};

export type WahooConnectionTokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  connectedAt: number;
  userId: string;
};

export type RefreshedWahooTokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
};

export function hasWahooAccount(
  session: SessionPayload | null | undefined,
): session is WahooSession {
  return Boolean(
    session &&
      !session.demo &&
      session.wahooAccessToken &&
      session.wahooRefreshToken &&
      session.wahooExpiresAt &&
      session.wahooConnectedAt &&
      session.wahooUserId,
  );
}

/** Saved Wahoo tokens for this session, or null when not connected. */
export function getWahooConnection(
  session: SessionPayload | null | undefined,
): WahooConnectionTokens | null {
  if (!hasWahooAccount(session)) return null;
  return {
    accessToken: session.wahooAccessToken,
    refreshToken: session.wahooRefreshToken,
    expiresAt: session.wahooExpiresAt,
    connectedAt: session.wahooConnectedAt,
    userId: session.wahooUserId,
  };
}

/**
 * Refresh the access token shortly before the two-hour expiry. Wahoo rotates
 * the refresh token and keeps the old pair valid until the new access token is
 * used, so refreshing only near expiry and sharing in-flight refreshes keeps
 * the connection under Wahoo's active-token limit.
 */
const REFRESH_WINDOW_SECONDS = 300;

const inFlightRefreshes = new Map<
  string,
  Promise<Awaited<ReturnType<typeof refreshWahooToken>>>
>();

const ROTATION_GRACE_MS = 10 * 60 * 1_000;
const MAX_ROTATIONS = 200;
const rotatedRefreshTokens = new Map<
  string,
  { tokens: RefreshedWahooTokens; storedAt: number }
>();

function rememberRotation(key: string, tokens: RefreshedWahooTokens): void {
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

function recallRotation(key: string): RefreshedWahooTokens | null {
  const entry = rotatedRefreshTokens.get(key);
  if (!entry) return null;
  if (Date.now() - entry.storedAt > ROTATION_GRACE_MS) {
    rotatedRefreshTokens.delete(key);
    return null;
  }
  return entry.tokens;
}

export async function ensureWahooTokens(
  connection: WahooConnectionTokens | null,
  options: WahooTokenRequestOptions = {},
): Promise<{ accessToken: string; refreshed: RefreshedWahooTokens | null }> {
  if (!connection) throw new WahooTokenError("unauthorized");
  const now = Math.floor(Date.now() / 1_000);
  if (connection.expiresAt - now > REFRESH_WINDOW_SECONDS) {
    return { accessToken: connection.accessToken, refreshed: null };
  }

  const key = connection.refreshToken;
  let pending = inFlightRefreshes.get(key);
  if (!pending) {
    pending = refreshWahooToken(connection.refreshToken, {
      fetchImpl: options.fetchImpl,
      signal: options.signal,
      timeoutMs: options.timeoutMs,
    });
    inFlightRefreshes.set(key, pending);
    const cleanup = () => {
      if (inFlightRefreshes.get(key) === pending) inFlightRefreshes.delete(key);
    };
    pending.then(cleanup, cleanup);
  }

  try {
    const next = await pending;
    const rotated: RefreshedWahooTokens = {
      accessToken: next.accessToken,
      refreshToken: next.refreshToken ?? connection.refreshToken,
      expiresAt: next.expiresAt,
    };
    if (rotated.refreshToken !== connection.refreshToken) {
      rememberRotation(key, rotated);
    }
    return { accessToken: rotated.accessToken, refreshed: rotated };
  } catch (error) {
    let mapped: WahooTokenError;
    if (error instanceof WahooTokenError) {
      switch (error.kind) {
        case "unauthorized":
          mapped = new WahooTokenError("unauthorized");
          break;
        case "rate_limited":
          mapped = new WahooTokenError("rate_limited");
          break;
        case "network":
          mapped = new WahooTokenError("network");
          break;
        case "timeout":
          mapped = new WahooTokenError("timeout");
          break;
        case "config":
          mapped = new WahooTokenError("config");
          break;
        default:
          mapped = new WahooTokenError("upstream");
      }
    } else {
      mapped = new WahooTokenError("upstream");
    }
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

function applyRefreshedWahooTokens(
  credentials: SessionInput,
  refreshed: RefreshedWahooTokens,
): SessionInput {
  return {
    ...credentials,
    wahooAccessToken: refreshed.accessToken,
    wahooRefreshToken: refreshed.refreshToken,
    wahooExpiresAt: refreshed.expiresAt,
  };
}

/** Store rotated Wahoo tokens in a fresh session cookie on the response. */
export async function setRefreshedWahooSession(
  response: NextResponse,
  session: SessionPayload,
  refreshed: RefreshedWahooTokens,
): Promise<void> {
  const next = applyRefreshedWahooTokens(sessionCredentials(session), refreshed);
  try {
    await persistConnectionKeys(session, next);
    const token = await createSessionToken(next);
    response.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions());
  } catch {
    // Keep the current session if it cannot be reissued.
  }
}

/** Build a safe JSON error response for a failed Wahoo call. */
export function wahooErrorResponse(error: unknown): NextResponse {
  const failure = wahooFailure(error);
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

export function wahooNoStoreJson(payload: unknown): NextResponse {
  const response = NextResponse.json(payload);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Vary", "Cookie");
  return response;
}
