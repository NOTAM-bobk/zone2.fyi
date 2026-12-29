import type { NextRequest } from "next/server";
import { AccountStoreError } from "@/lib/account/supabase";
import { jsonError } from "@/lib/http";
import { googleWriteRateLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";
import { readSessionFromCookies } from "@/lib/session-server";
import { parseWearableProviderId } from "@/lib/wearables/catalog";
import {
  ensureWearableTokens,
  getWearableConnection,
  setRefreshedWearableSession,
  wearableErrorResponse,
  wearableNoStoreJson,
} from "@/lib/wearables/session";
import { getWearableSyncState } from "@/lib/wearables/store";
import {
  markWearableSyncFailure,
  syncWearableConnection,
} from "@/lib/wearables/sync";
import { wearableFailure } from "@/lib/wearables/errors";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type RouteContext = { params: Promise<{ provider: string }> };

function unavailable() {
  return jsonError(503, "wearable_storage_error", "Something's not right. Try again.");
}

/** Last sync status for the Settings connection card. */
export async function GET(request: NextRequest, context: RouteContext) {
  void request;
  const { provider: rawProvider } = await context.params;
  const provider = parseWearableProviderId(rawProvider);
  if (!provider) {
    return jsonError(404, "not_found", "That connection does not exist.");
  }
  const session = await readSessionFromCookies();
  if (!session) {
    return jsonError(401, "unauthorized", "Sign in to check your connection.");
  }
  if (session.demo || !session.account) {
    return wearableNoStoreJson({
      ok: true,
      provider,
      connected: false,
      storageReady: false,
      lastSyncedAt: null,
      lastAttemptAt: null,
      lastStatus: null,
      lastError: null,
      activitiesSynced: 0,
      wellnessSynced: 0,
      skippedDuplicates: 0,
    });
  }
  const connection = getWearableConnection(session, provider);
  let state = null;
  let storageReady = true;
  try {
    state = await getWearableSyncState(session.account.id, provider);
  } catch (error) {
    if (error instanceof AccountStoreError) storageReady = false;
    else throw error;
  }
  return wearableNoStoreJson({
    ok: true,
    provider,
    connected: Boolean(connection),
    storageReady,
    lastSyncedAt: state?.lastSyncedAt ?? null,
    lastAttemptAt: state?.lastAttemptAt ?? null,
    lastStatus: state?.lastStatus ?? null,
    lastError: state?.lastError ?? null,
    activitiesSynced: state?.activitiesSynced ?? 0,
    wellnessSynced: state?.wellnessSynced ?? 0,
    skippedDuplicates: state?.skippedDuplicates ?? 0,
  });
}

/** Pull recent workouts and wellness data now. */
export async function POST(request: NextRequest, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const { provider: rawProvider } = await context.params;
  const provider = parseWearableProviderId(rawProvider);
  if (!provider) {
    return jsonError(404, "not_found", "That connection does not exist.");
  }
  const session = await readSessionFromCookies();
  if (!session) {
    return jsonError(401, "unauthorized", "Sign in to sync your connection.");
  }
  if (session.demo) {
    return jsonError(
      403,
      "demo_read_only",
      "Demo mode is read-only. Connect your account to sync a wearable.",
    );
  }
  if (!session.account) {
    return jsonError(409, "account_required", "Create a zone2 account to sync a wearable.");
  }
  const connection = getWearableConnection(session, provider);
  if (!connection) {
    return jsonError(
      409,
      `${provider}_not_connected`,
      "Connect this wearable in Settings first.",
    );
  }

  const limit = googleWriteRateLimiter.check(`wearableSync:${session.sid}`);
  if (!limit.allowed) {
    return jsonError(
      429,
      "rate_limited",
      "Too many syncs. Wait a minute, then try again.",
      { headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  try {
    const { accessToken, refreshed } = await ensureWearableTokens(connection, {
      signal: request.signal,
    });
    const result = await syncWearableConnection({
      accountId: session.account.id,
      provider,
      accessToken,
      userId: connection.userId,
      signal: request.signal,
    });
    const response = wearableNoStoreJson({ ok: true, ...result });
    if (refreshed) {
      await setRefreshedWearableSession(response, session, provider, refreshed);
    }
    return response;
  } catch (error) {
    if (error instanceof AccountStoreError) return unavailable();
    const failure = wearableFailure(provider, error);
    const isAuthFailure = failure.status === 401;
    if (!isAuthFailure) {
      await markWearableSyncFailure(
        session.account.id,
        provider,
        failure.message,
      );
    }
    return wearableErrorResponse(provider, error);
  }
}
