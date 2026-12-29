import { NextResponse } from "next/server";
import { persistConnectionKeys } from "@/lib/account/connections";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  sessionCookieOptions,
  sessionCredentials,
  type SessionInput,
  type SessionPayload,
  type WearableConnectionRecord,
  type WearableConnections,
} from "@/lib/session";
import type { WearableProviderId } from "./catalog";
import { WearableTokenError, wearableFailure } from "./errors";
import {
  refreshWearableToken,
  type WearableTokenRequestOptions,
} from "./tokens";

export type WearableConnectionTokens = Omit<
  WearableConnectionRecord,
  "userId"
> & {
  provider: WearableProviderId;
  userId: string | null;
};

export type RefreshedWearableTokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
};

/** Saved connection for one wearable provider, or null when not connected. */
export function getWearableConnection(
  session: SessionPayload | null | undefined,
  provider: WearableProviderId,
): WearableConnectionTokens | null {
  if (!session || session.demo) return null;
  const entry = session.wearables?.[provider];
  if (
    !entry ||
    !entry.accessToken ||
    !entry.refreshToken ||
    !entry.expiresAt ||
    !entry.connectedAt
  ) {
    return null;
  }
  return {
    provider,
    accessToken: entry.accessToken,
    refreshToken: entry.refreshToken,
    expiresAt: entry.expiresAt,
    connectedAt: entry.connectedAt,
    userId: entry.userId ?? null,
  };
}

export function hasWearableAccount(
  session: SessionPayload | null | undefined,
  provider: WearableProviderId,
): boolean {
  return getWearableConnection(session, provider) !== null;
}

/** Refresh the access token shortly before it expires. */
const REFRESH_WINDOW_SECONDS = 300;

const inFlightRefreshes = new Map<
  string,
  Promise<Awaited<ReturnType<typeof refreshWearableToken>>>
>();

const ROTATION_GRACE_MS = 10 * 60 * 1_000;
const MAX_ROTATIONS = 200;
const rotatedRefreshTokens = new Map<
  string,
  { tokens: RefreshedWearableTokens; storedAt: number }
>();

function refreshKey(provider: WearableProviderId, refreshToken: string): string {
  return `${provider}:${refreshToken}`;
}

function rememberRotation(key: string, tokens: RefreshedWearableTokens): void {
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

function recallRotation(key: string): RefreshedWearableTokens | null {
  const entry = rotatedRefreshTokens.get(key);
  if (!entry) return null;
  if (Date.now() - entry.storedAt > ROTATION_GRACE_MS) {
    rotatedRefreshTokens.delete(key);
    return null;
  }
  return entry.tokens;
}

export async function ensureWearableTokens(
  connection: WearableConnectionTokens | null,
  options: WearableTokenRequestOptions = {},
): Promise<{ accessToken: string; refreshed: RefreshedWearableTokens | null }> {
  if (!connection) throw new WearableTokenError("unauthorized", 401);

  const now = Math.floor(Date.now() / 1_000);
  if (connection.expiresAt - now > REFRESH_WINDOW_SECONDS) {
    return { accessToken: connection.accessToken, refreshed: null };
  }

  const key = refreshKey(connection.provider, connection.refreshToken);
  let pending = inFlightRefreshes.get(key);
  if (!pending) {
    pending = refreshWearableToken(connection.provider, connection.refreshToken, {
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
    const rotated: RefreshedWearableTokens = {
      accessToken: next.accessToken,
      refreshToken: next.refreshToken ?? connection.refreshToken,
      expiresAt: next.expiresAt,
    };
    if (rotated.refreshToken !== connection.refreshToken) {
      rememberRotation(key, rotated);
    }
    return { accessToken: rotated.accessToken, refreshed: rotated };
  } catch (error) {
    let mapped: WearableTokenError;
    if (error instanceof WearableTokenError) {
      switch (error.kind) {
        case "unauthorized":
        case "config":
        case "rate_limited":
        case "network":
        case "timeout":
          mapped = new WearableTokenError(error.kind, error.status);
          break;
        default:
          mapped = new WearableTokenError("upstream");
      }
    } else {
      mapped = new WearableTokenError("upstream");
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

/** Next credentials with one provider's connection added or replaced. */
export function withWearableConnection(
  credentials: SessionInput,
  provider: WearableProviderId,
  record: WearableConnectionRecord,
): SessionInput {
  const wearables: WearableConnections = { ...(credentials.wearables ?? {}) };
  wearables[provider] = record;
  return { ...credentials, wearables };
}

/** Next credentials with one provider's connection removed. */
export function withoutWearableConnection(
  credentials: SessionInput,
  provider: WearableProviderId,
): SessionInput {
  if (!credentials.wearables) return credentials;
  const wearables: WearableConnections = { ...credentials.wearables };
  delete wearables[provider];
  const next: SessionInput = { ...credentials };
  if (Object.keys(wearables).length > 0) next.wearables = wearables;
  else delete next.wearables;
  return next;
}

/** Store rotated wearable tokens in a fresh session cookie on the response. */
export async function setRefreshedWearableSession(
  response: NextResponse,
  session: SessionPayload,
  provider: WearableProviderId,
  refreshed: RefreshedWearableTokens,
): Promise<void> {
  const current = session.wearables?.[provider];
  const next = withWearableConnection(sessionCredentials(session), provider, {
    accessToken: refreshed.accessToken,
    refreshToken: refreshed.refreshToken,
    expiresAt: refreshed.expiresAt,
    connectedAt: current?.connectedAt ?? Math.floor(Date.now() / 1_000),
    ...(current?.userId !== undefined ? { userId: current.userId } : {}),
  });
  try {
    await persistConnectionKeys(session, next);
    const token = await createSessionToken(next);
    response.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions());
  } catch {
    // Keep the current session if it cannot be reissued.
  }
}

export function wearableErrorResponse(
  provider: WearableProviderId,
  error: unknown,
): NextResponse {
  const failure = wearableFailure(provider, error);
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

export function wearableNoStoreJson(payload: unknown): NextResponse {
  const response = NextResponse.json(payload);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Vary", "Cookie");
  return response;
}
