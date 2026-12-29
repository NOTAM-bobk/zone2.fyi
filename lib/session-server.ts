import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { getAuth } from "@/lib/auth";
import { accountInfoFromAuthUser } from "@/lib/auth/provision";
import {
  keysFromSession,
  loadStoredConnectionKeys,
  mergeConnectionKeys,
  type ConnectionKeys,
} from "@/lib/account/connections";
import { providersFromSession, sessionHomePath } from "@/lib/providers";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  readSessionToken,
  type SessionPayload,
} from "@/lib/session";

/**
 * Read the Better Auth session once per request. A valid signed session data
 * cookie answers from the cookie cache without touching Supabase, which keeps
 * free-tier usage low. Only signed-in account sessions reach this; demos stop
 * earlier.
 */
export const readAuthSession = cache(async () => {
  try {
    return await getAuth().api.getSession({ headers: await headers() });
  } catch {
    return null;
  }
});

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/** Cookie-name fragments that can carry a signed-in, demo, or account session. */
const SESSION_COOKIE_HINTS = [
  SESSION_COOKIE_NAME,
  "zone2.session_token",
  "zone2.session_data",
] as const;

/** True when the request may carry a session and needs full session resolution. */
export function hasSessionCookieHeader(
  cookieHeader: string | null | undefined,
): boolean {
  return (
    typeof cookieHeader === "string" &&
    SESSION_COOKIE_HINTS.some((hint) => cookieHeader.includes(hint))
  );
}

type AuthSession = NonNullable<Awaited<ReturnType<typeof readAuthSession>>>;

function toAccountSession(authSession: AuthSession): SessionPayload | null {
  const account = accountInfoFromAuthUser(authSession.user);
  if (!account) return null;

  const now = Date.now();
  const createdMs = new Date(authSession.session.createdAt).getTime();
  const expiresMs = new Date(authSession.session.expiresAt).getTime();
  const exp = Math.max(
    Math.floor((Number.isFinite(expiresMs) ? expiresMs : now + SESSION_TTL_SECONDS * 1000) / 1000),
    Math.floor(now / 1000) + 60,
  );
  const iat = Math.min(
    Math.floor((Number.isFinite(createdMs) ? createdMs : now) / 1000),
    exp - 1,
  );
  const rawId = String(authSession.session.id ?? "");
  const sid = SESSION_ID_PATTERN.test(rawId)
    ? rawId
    : rawId.replace(/[^A-Za-z0-9_-]/g, "").padEnd(16, "0").slice(0, 64);

  return { v: 1, sid, iat, exp, account };
}

/**
 * Merge keys saved on the account into an account session.
 *
 * Account storage is the default and is the way people get their connected
 * data on a new device. The cookie's `keysSynced` marker stops the database
 * read on later requests, and a local-only choice (`keyStore: "local"`) skips
 * it entirely. Local cookie keys win over saved keys when both exist.
 */
async function mergeAccountKeys(
  local: SessionPayload | null,
  accountSession: SessionPayload,
): Promise<SessionPayload> {
  const account = accountSession.account;
  if (!account) return accountSession;
  const base: SessionPayload = {
    ...(local ?? accountSession),
    account,
  };
  if (local?.keyStore === "local") {
    delete base.keysSynced;
    return base;
  }
  if (local?.keysSynced === true) {
    return { ...base, keysSynced: true };
  }

  let saved: ConnectionKeys | null = null;
  try {
    saved = await loadStoredConnectionKeys(account.id);
  } catch {
    saved = null;
  }
  if (!saved) {
    delete base.keysSynced;
    delete base.keyStore;
    return base;
  }
  const merged = mergeConnectionKeys(saved, keysFromSession(local));
  const next: SessionPayload = { ...base, ...merged, account };
  // Leave keysSynced unset so the browser asks /api/auth/keys once to store
  // the merged keys and marker in a fresh cookie.
  delete next.keysSynced;
  delete next.keyStore;
  return next;
}

function hasWearableSession(session: SessionPayload): boolean {
  return Boolean(
    session.wearables &&
      Object.values(session.wearables).some(
        (entry) => entry?.accessToken && entry?.refreshToken && entry?.connectedAt,
      ),
  );
}

function hasProviderCredentials(session: SessionPayload): boolean {
  return Boolean(
    (session.apiKey && session.athleteId) ||
      session.garminApiKey ||
      session.garminMcpUrl ||
      session.aiApiKey ||
      session.todoistApiKey ||
      session.googleTasksRefreshToken ||
      session.googleCalendarRefreshToken ||
      (session.fitbitAccessToken &&
        session.fitbitRefreshToken &&
        session.fitbitConnectedAt) ||
      (session.corosAccessToken &&
        session.corosRefreshToken &&
        session.corosConnectedAt) ||
      (session.wahooAccessToken &&
        session.wahooRefreshToken &&
        session.wahooExpiresAt &&
        session.wahooConnectedAt &&
        session.wahooUserId) ||
      hasWearableSession(session) ||
      (session.stravaAccessToken &&
        session.stravaRefreshToken &&
        session.stravaAthleteId),
  );
}

/**
 * Combine the app cookie with the Better Auth session.
 *
 * - Demo sessions never combine with an account session.
 * - Account details come only from Better Auth, so any leftover account in an
 *   older app cookie is dropped. Without a Better Auth session, the cookie
 *   keeps only provider keys.
 */
async function resolveSession(
  appSession: SessionPayload | null,
  authSession: AuthSession | null,
): Promise<SessionPayload | null> {
  if (appSession?.demo === true) return appSession;

  const accountSession = authSession ? toAccountSession(authSession) : null;
  if (appSession) {
    const rest: SessionPayload = { ...appSession, account: undefined };
    if (accountSession) {
      return mergeAccountKeys(rest, accountSession);
    }
    return hasProviderCredentials(rest) ? rest : null;
  }
  return accountSession ? mergeAccountKeys(null, accountSession) : null;
}

/**
 * Resolve the signed-in session for server components, layouts, and routes.
 *
 * - Better Auth owns account sign-in. Its user provides the account profile
 *   and its session id becomes the app session id.
 * - Connection keys live on the account by default (encrypted in Supabase) or
 *   on this device only when chosen in Settings. The app's encrypted cookie
 *   keeps a cache of them and carries demo mode.
 * - Older cookies that carried an account without a Better Auth session no
 *   longer grant account access; those people sign in again once.
 */
export async function readSessionFromCookies(): Promise<SessionPayload | null> {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const appSession = token ? await readSessionToken(token) : null;
  if (appSession?.demo === true) return appSession;
  return resolveSession(appSession, await readAuthSession());
}

/**
 * Resolve the session for a route handler from its own request. Uses the
 * same rules as readSessionFromCookies: account access needs a valid Better
 * Auth session, and an app cookie with a leftover account does not grant it.
 */
export async function readSessionFromRequest(
  request: NextRequest,
): Promise<SessionPayload | null> {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const appSession = token ? await readSessionToken(token) : null;
  if (appSession?.demo === true) return appSession;

  let authSession: AuthSession | null = null;
  try {
    authSession = await getAuth().api.getSession({ headers: request.headers });
  } catch {
    authSession = null;
  }
  return resolveSession(appSession, authSession);
}

export async function requireSession(): Promise<SessionPayload> {
  const session = await readSessionFromCookies();
  if (!session) redirect("/");
  return session;
}

export type IntervalsSession = SessionPayload & {
  apiKey: string;
  athleteId: string;
};

/**
 * Session for pages that read training data from intervals.icu, Garmin,
 * Fitbit, COROS, or Wahoo (Calendar, Activities, Fitness, Tools). Returns null
 * when none is set.
 */
export async function readTrainingDataSession(): Promise<SessionPayload | null> {
  const session = await requireSession();
  if (session.demo) return session;
  if (
    (session.apiKey && session.athleteId) ||
    session.garminApiKey ||
    (session.fitbitAccessToken &&
      session.fitbitRefreshToken &&
      session.fitbitConnectedAt) ||
    (session.corosAccessToken &&
      session.corosRefreshToken &&
      session.corosConnectedAt &&
      session.corosMcpUrl) ||
    (session.wahooAccessToken &&
      session.wahooRefreshToken &&
      session.wahooExpiresAt &&
      session.wahooConnectedAt &&
      session.wahooUserId) ||
    hasWearableSession(session)
  ) {
    return session;
  }
  return null;
}

/**
 * Pages that read intervals.icu redirect to the home page for the connected
 * accounts when intervals.icu is missing (Automation for Strava-only
 * sessions, or the landing page).
 */
export async function requireIntervalsSession(): Promise<IntervalsSession> {
  const session = await requireSession();
  if (session.demo) {
    // Demo pages read sample data through the proxy, never real credentials.
    return { ...session, apiKey: "demo-mode", athleteId: "i0" };
  }
  if (!session.apiKey || !session.athleteId) {
    redirect(
      sessionHomePath(providersFromSession(session), Boolean(session.account)),
    );
  }
  return session as IntervalsSession;
}

