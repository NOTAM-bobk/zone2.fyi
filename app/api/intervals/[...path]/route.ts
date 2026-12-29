import { NextResponse, type NextRequest } from "next/server";
import type { ZodError } from "zod";
import {
  applyActivityStatEdits,
  parseActivityStatEdits,
} from "@/lib/activity-stat-edits";
import {
  deleteAccountEvent,
  getActivityMeta,
  getActivityStatEdits,
  listActivityStatEdits,
  listAccountEvents,
  saveAccountEvent,
  saveActivityMeta,
  saveActivityStatEdits,
} from "@/lib/account/supabase";
import { buildActivityFileCurves } from "@/lib/activity-files/curves";
import { ActivityStoreError } from "@/lib/activity-files/db";
import { ActivityStorageError } from "@/lib/activity-files/object-storage";
import { isValidActivityId } from "@/lib/activity-id";
import {
  activityEditSchema,
  normalizeActivityDescription,
} from "@/lib/activity-notes";
import { combineCurveSets } from "@/lib/curves";
import { buildDemoProxyPayload, demoTodayKey } from "@/lib/demo/data";
import { buildCorosProxyPayload } from "@/lib/coros/proxy";
import {
  corosErrorResponse,
  ensureCorosTokens,
  getCorosConnection,
  hasCorosAccount,
  setRefreshedCorosSession,
} from "@/lib/coros/session";
import { buildWahooProxyPayload } from "@/lib/wahoo/proxy";
import { hasWahooAccount } from "@/lib/wahoo/session";
import {
  WEARABLE_PROVIDER_IDS,
  type WearableProviderId,
} from "@/lib/wearables/catalog";
import { buildWearableProxyPayload } from "@/lib/wearables/proxy";
import { getWearableConnection } from "@/lib/wearables/session";
import { buildFitbitProxyPayload } from "@/lib/fitbit/proxy";
import {
  ensureFitbitTokens,
  fitbitErrorResponse,
  getFitbitConnection,
  hasFitbitAccount,
  setRefreshedFitbitSession,
} from "@/lib/fitbit/session";
import { garminProxyFailure } from "@/lib/garmin/errors";
import { buildGarminProxyPayload } from "@/lib/garmin/proxy";
import { jsonError } from "@/lib/http";
import type {
  AthleteCurve,
  CalendarEventSummary,
} from "@/lib/intervals/types";
import { proxyFailure } from "@/lib/intervals/errors";
import {
  clearIntervalsSessionCache,
  intervalsCacheKey,
  intervalsCacheTtlMs,
  intervalsResponseCache,
  isServerCacheEnabled,
  wantsFreshData,
} from "@/lib/intervals/cache";
import {
  resolveEventMutationTarget,
  resolveProxyTarget,
  type ProxyTarget,
} from "@/lib/intervals/proxy-policy";
import { fetchIntervalsActivityStreams } from "@/lib/intervals/streams";
import {
  toPublicActivities,
  toPublicActivityDetail,
  toPublicActivityStreams,
  toPublicActivityZoneSummaries,
  toPublicAthlete,
  toPublicAthleteCurves,
  toPublicEvent,
  toPublicEvents,
  toPublicIntervals,
  toPublicSportSettings,
  toPublicWellness,
  toPublicWellnessList,
} from "@/lib/intervals/sanitize";
import {
  ACTIVITY_UPLOAD_MAX_BYTES,
  ACTIVITY_UPLOAD_MAX_LABEL,
  manualActivityWriteSchema,
  toUpstreamManualActivityPayload,
  validateActivityUploadFile,
} from "@/lib/activity-upload";
import {
  IntervalsRequestError,
  intervalsGet,
  intervalsUpload,
  intervalsWrite,
} from "@/lib/intervals/server";
import {
  eventRescheduleSchema,
  eventWriteSchema,
  toUpstreamEventPayload,
  toUpstreamReschedulePayload,
  type EventRescheduleInput,
  type EventWriteInput,
} from "@/lib/planning";
import {
  eventWriteRateLimiter,
  proxyRateLimiter,
} from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";
import {
  SESSION_COOKIE_NAME,
  clearSessionCookieOptions,
  readSessionToken,
  type SessionPayload,
} from "@/lib/session";

/** Garmin-only reads pace requests about one second apart, so curves can need several seconds. */
export const maxDuration = 60;

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

type RouteSession = SessionPayload & {
  apiKey: string;
  athleteId: string;
  /**
   * Set when intervals.icu is not connected but Garmin is. Reads are then
   * answered from Garmin and calendar events are kept in the account.
   */
  garminOnly?: boolean;
  /**
   * Set when intervals.icu and Garmin are not connected but Fitbit (through
   * Google Health) is. Reads are answered from Fitbit and calendar events are
   * kept in the account.
   */
  fitbitOnly?: boolean;
  /**
   * Set when intervals.icu, Garmin, and Fitbit are not connected but COROS
   * is. Reads are answered from COROS MCP and calendar events are kept in the
   * account.
   */
  corosOnly?: boolean;
  /**
   * Set when intervals.icu, Garmin, Fitbit, and COROS are not connected but
   * Wahoo is. Reads are answered from webhook-imported Wahoo workout
   * summaries and calendar events are kept in the account.
   */
  wahooOnly?: boolean;
  /**
   * Set when intervals.icu, Garmin, Fitbit, COROS, and Wahoo are not connected
   * but Polar, Suunto, Withings, Oura, or WHOOP is. Reads come from the
   * synced wearable tables.
   */
  wearableOnly?: WearableProviderId;
  /**
   * Set when intervals.icu, Garmin, Fitbit, COROS, and Wahoo are not connected. Only curves
   * built from the account's uploaded activity files are answered.
   */
  filesOnly?: boolean;
};

type AuthResult =
  | { ok: true; session: RouteSession }
  | { ok: false; response: NextResponse };

const MAX_WRITE_BODY_LENGTH = 16_384;
/** Multipart overhead on top of the largest accepted activity file. */
const MAX_UPLOAD_BODY_LENGTH = ACTIVITY_UPLOAD_MAX_BYTES + 64 * 1024;

async function authenticate(request: NextRequest): Promise<AuthResult> {
  let session: SessionPayload | null;

  try {
    const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    session = await readSessionToken(token);
  } catch (error) {
    const failure = proxyFailure(error);
    return {
      ok: false,
      response: jsonError(failure.status, failure.code, failure.message),
    };
  }

  if (!session) {
    return {
      ok: false,
      response: jsonError(
        401,
        "reauth_required",
        "Connect your intervals.icu account to continue.",
      ),
    };
  }

  // Demo sessions never reach upstream. The placeholder credentials only keep
  // the route types simple; every handler checks `session.demo` first.
  if (session.demo) {
    return {
      ok: true,
      session: { ...session, apiKey: "demo-mode", athleteId: "i0" },
    };
  }

  if ((!session.apiKey || !session.athleteId) && session.garminApiKey) {
    return {
      ok: true,
      session: {
        ...session,
        apiKey: "",
        athleteId: "garmin",
        garminOnly: true,
      },
    };
  }

  if ((!session.apiKey || !session.athleteId) && hasFitbitAccount(session)) {
    return {
      ok: true,
      session: {
        ...session,
        apiKey: "",
        athleteId: "fitbit",
        fitbitOnly: true,
      },
    };
  }

  if ((!session.apiKey || !session.athleteId) && hasCorosAccount(session)) {
    return {
      ok: true,
      session: {
        ...session,
        apiKey: "",
        athleteId: "coros",
        corosOnly: true,
      },
    };
  }

  if ((!session.apiKey || !session.athleteId) && hasWahooAccount(session)) {
    return {
      ok: true,
      session: {
        ...session,
        apiKey: "",
        athleteId: "wahoo",
        wahooOnly: true,
      },
    };
  }

  if (!session.apiKey || !session.athleteId) {
    for (const provider of WEARABLE_PROVIDER_IDS) {
      if (getWearableConnection(session, provider)) {
        return {
          ok: true,
          session: {
            ...session,
            apiKey: "",
            athleteId: provider,
            wearableOnly: provider,
          },
        };
      }
    }
  }

  // Signed-in accounts without a data connection can still build curves from
  // their uploaded activity files.
  if ((!session.apiKey || !session.athleteId) && session.account) {
    return {
      ok: true,
      session: {
        ...session,
        apiKey: "",
        athleteId: "files",
        filesOnly: true,
      },
    };
  }

  if (!session.apiKey || !session.athleteId) {
    return {
      ok: false,
      response: jsonError(
        409,
        "intervals_not_connected",
        "Connect intervals.icu to use this page.",
      ),
    };
  }

  return { ok: true, session: session as RouteSession };
}

function proxyErrorResponse(error: unknown): NextResponse {
  const failure = proxyFailure(error);
  const response = jsonError(failure.status, failure.code, failure.message, {
    headers:
      failure.code === "rate_limited" ? { "Retry-After": "60" } : undefined,
  });
  if (failure.clearSession) {
    response.cookies.set(
      SESSION_COOKIE_NAME,
      "",
      clearSessionCookieOptions(),
    );
  }
  return response;
}

function rateLimitResponse(retryAfterSeconds: number): NextResponse {
  return jsonError(
    429,
    "rate_limited",
    "Too many requests. Wait a few seconds, then try again.",
    { headers: { "Retry-After": String(retryAfterSeconds) } },
  );
}

function demoReadOnlyResponse(): NextResponse {
  return jsonError(
    403,
    "demo_read_only",
    "Demo mode is read-only. Connect your account to make changes.",
  );
}

function garminUploadResponse(): NextResponse {
  return jsonError(
    409,
    "intervals_not_connected",
    "Garmin and Fitbit add activities from your watch automatically. Connect intervals.icu to upload or add activities by hand.",
  );
}

/**
 * Apply the athlete's hand-edited stats to an activity detail or list. Returns
 * a new payload so cached provider payloads are never changed. A missing
 * column or table leaves the payload as it is.
 */
async function applyStatEditsToPayload(
  payload: Record<string, unknown>,
  resource: string,
  account: { id: string } | undefined | null,
  activityId: string,
): Promise<Record<string, unknown>> {
  if (!account) return payload;
  if (resource === "activityDetail") {
    const activity = payload.activity;
    if (!activity || typeof activity !== "object") return payload;
    const edits = await getActivityStatEdits(account.id, activityId).catch(
      () => null,
    );
    if (!edits) return payload;
    return {
      ...payload,
      activity: applyActivityStatEdits(
        activity as Record<string, unknown>,
        edits,
      ),
    };
  }
  if (resource === "activities" || resource === "activitiesAround") {
    const activities = payload.activities;
    if (!Array.isArray(activities) || activities.length === 0) return payload;
    const edits = await listActivityStatEdits(account.id).catch(() => null);
    if (!edits || edits.size === 0) return payload;
    return {
      ...payload,
      activities: activities.map((item) => {
        const id = (item as { id?: unknown })?.id;
        const found = typeof id === "string" ? edits.get(id) : undefined;
        return found
          ? applyActivityStatEdits(item as Record<string, unknown>, found)
          : item;
      }),
    };
  }
  return payload;
}

/** Apply name, description, and effort edits saved in the zone2 account. */
async function applyAccountActivityMeta(
  payload: Record<string, unknown>,
  account: { id: string } | undefined,
  activityId: string,
): Promise<void> {
  if (!account) return;
  const meta = await getActivityMeta(account.id, activityId).catch(() => null);
  const activity = (payload as { activity?: Record<string, unknown> }).activity;
  if (!meta || !activity) return;
  if (meta.title !== null) activity.name = meta.title;
  if (meta.description !== null) activity.description = meta.description;
  if (meta.rpe !== null) activity.rpe = meta.rpe;
  if (meta.feel !== null) activity.feel = meta.feel;
  if (meta.carbsUsedGrams !== null) {
    activity.carbsUsedGrams = meta.carbsUsedGrams;
  }
  if (meta.carbsIngestedGrams !== null) {
    activity.carbsIngestedGrams = meta.carbsIngestedGrams;
  }
}

function validationFailure(error: ZodError): NextResponse {
  const issue = error.issues[0];
  const field = typeof issue?.path[0] === "string" ? issue.path[0] : undefined;
  return jsonError(
    400,
    "validation_error",
    issue?.message ?? "Check the event details and try again.",
    field ? { field } : undefined,
  );
}

type JsonBodyResult =
  | { ok: true; body: unknown }
  | { ok: false; response: NextResponse };

async function readJsonBody(request: NextRequest): Promise<JsonBodyResult> {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("application/json")) {
    return {
      ok: false,
      response: jsonError(415, "validation_error", "Send this request as JSON."),
    };
  }

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (
    Number.isFinite(declaredLength) &&
    declaredLength > MAX_WRITE_BODY_LENGTH
  ) {
    return {
      ok: false,
      response: jsonError(413, "validation_error", "The request is too large."),
    };
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return {
      ok: false,
      response: jsonError(400, "validation_error", "Could not read the request."),
    };
  }
  if (rawBody.length > MAX_WRITE_BODY_LENGTH) {
    return {
      ok: false,
      response: jsonError(413, "validation_error", "The request is too large."),
    };
  }

  try {
    return { ok: true, body: JSON.parse(rawBody) as unknown };
  } catch {
    return {
      ok: false,
      response: jsonError(
        400,
        "validation_error",
        "Send a valid JSON body.",
      ),
    };
  }
}

function noStoreJson(payload: unknown): NextResponse {
  const response = NextResponse.json(payload);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Vary", "Cookie");
  return response;
}

type CurveRequest = { kind: "power" | "pace"; specs: string[] };

function curveRequest(target: ProxyTarget): CurveRequest | null {
  if (target.resource !== "athleteCurves") return null;
  const kind = target.curveKind;
  const specs = (target.query?.curves ?? "").split(",").filter(Boolean);
  if ((kind !== "power" && kind !== "pace") || specs.length === 0) {
    return null;
  }
  return { kind, specs };
}

/** Curves from the account's uploaded activity files, if the account has any. */
async function uploadedFileCurves(
  accountId: string | undefined,
  curve: CurveRequest | null,
  signal?: AbortSignal,
): Promise<AthleteCurve[]> {
  if (!accountId || !curve) return [];
  return buildActivityFileCurves({
    accountId,
    kind: curve.kind,
    specs: curve.specs,
    signal,
  });
}

function garminErrorResponse(error: unknown): NextResponse {
  const failure = garminProxyFailure(error);
  return jsonError(failure.status, failure.code, failure.message, {
    headers: failure.retryAfterSeconds
      ? { "Retry-After": String(failure.retryAfterSeconds) }
      : undefined,
  });
}

async function garminRead(
  request: NextRequest,
  session: RouteSession,
  target: NonNullable<ReturnType<typeof resolveProxyTarget>>,
  path: string[],
): Promise<NextResponse> {
  const garminApiKey = session.garminApiKey;
  if (!garminApiKey) {
    return jsonError(409, "intervals_not_connected", "Connect a data source to use this page.");
  }
  const account = session.account;
  const load = () =>
    buildGarminProxyPayload(
      target,
      path,
      {
        apiKey: garminApiKey,
        accountName: account?.displayName ?? null,
        loadAccountEvents: account
          ? () => listAccountEvents(account.id, 1_000)
          : undefined,
      },
      { signal: request.signal },
    );
  try {
    // Saved account events change on every edit, so they are never cached.
    const cacheable = isServerCacheEnabled() && target.resource !== "events";
    const payload = (cacheable
      ? await intervalsResponseCache.getOrLoad(
          intervalsCacheKey(session.sid, `garmin:${path.join("/")}`, target.query),
          intervalsCacheTtlMs(target.resource),
          load,
          { bypass: wantsFreshData(request) },
        )
      : await load()) as Record<string, unknown> | null;
    if (!payload) {
      return jsonError(404, "not_found", "Garmin has no data for this item.");
    }
    // Name, description, and effort edits on Garmin activities live in the
    // account because Garmin does not let the app write them back.
    if (target.resource === "activityDetail") {
      await applyAccountActivityMeta(payload, session.account, path[1] ?? "");
    }
    // Uploaded activity files add their best efforts to the Garmin curve.
    // Merge after the cache read so a new upload shows up at once and the
    // cached Garmin payload is never changed in place.
    let responsePayload: Record<string, unknown> = await applyStatEditsToPayload(
      payload,
      target.resource,
      account,
      path[1] ?? "",
    );
    const curve = curveRequest(target);
    if (curve && session.account) {
      try {
        const fileCurves = await uploadedFileCurves(
          session.account.id,
          curve,
          request.signal,
        );
        if (fileCurves.length > 0) {
          const existing = Array.isArray(payload.curves)
            ? (payload.curves as AthleteCurve[])
            : [];
          responsePayload = {
            ...payload,
            curves: combineCurveSets(curve.kind, existing, fileCurves),
          };
        }
      } catch {
        // Uploaded file curves are optional; the Garmin curve still returns.
      }
    }
    const response = NextResponse.json(responsePayload);
    response.headers.set(
      "Cache-Control",
      target.resource === "events"
        ? "no-store"
        : "private, max-age=60, stale-while-revalidate=300",
    );
    response.headers.set("Vary", "Cookie");
    return response;
  } catch (error) {
    return garminErrorResponse(error);
  }
}

/** Add uploaded activity file curves to a Fitbit-only curve payload. */
async function fitbitRead(
  request: NextRequest,
  session: RouteSession,
  target: NonNullable<ReturnType<typeof resolveProxyTarget>>,
  path: string[],
): Promise<NextResponse> {
  const connection = getFitbitConnection(session);
  if (!connection) {
    return jsonError(409, "intervals_not_connected", "Connect Fitbit to use this page.");
  }
  const account = session.account;
  try {
    const { accessToken, refreshed } = await ensureFitbitTokens(connection, {
      signal: request.signal,
    });
    const load = () =>
      buildFitbitProxyPayload(
        target,
        path,
        {
          accessToken,
          accountName: account?.displayName ?? null,
                      loadAccountEvents: account
              ? () => listAccountEvents(account.id, 1_000)
              : undefined,
        },
        {
          signal: request.signal,
          bypassCache: wantsFreshData(request),
        },
      );
    // Saved account events change on every edit, so they are never cached.
    const cacheable = isServerCacheEnabled() && target.resource !== "events";
    const payload = (cacheable
      ? await intervalsResponseCache.getOrLoad(
          intervalsCacheKey(session.sid, `fitbit:${path.join("/")}`, target.query),
          intervalsCacheTtlMs(target.resource),
          load,
          { bypass: wantsFreshData(request) },
        )
      : await load()) as Record<string, unknown> | null;
    if (!payload) {
      return jsonError(404, "not_found", "Fitbit has no data for this item.");
    }
    // Name, description, and effort edits on Fitbit activities live in the
    // account because the health API is read-only.
    if (target.resource === "activityDetail") {
      await applyAccountActivityMeta(payload, account, path[1] ?? "");
    }
    // Uploaded activity files add their best efforts to the curve list.
    let responsePayload: Record<string, unknown> = await applyStatEditsToPayload(
      payload,
      target.resource,
      account,
      path[1] ?? "",
    );
    const curve = curveRequest(target);
    if (curve && account) {
      try {
        const fileCurves = await uploadedFileCurves(
          account.id,
          curve,
          request.signal,
        );
        if (fileCurves.length > 0) {
          const existing = Array.isArray(payload.curves)
            ? (payload.curves as AthleteCurve[])
            : [];
          responsePayload = {
            ...payload,
            curves: combineCurveSets(curve.kind, existing, fileCurves),
          };
        }
      } catch {
        // Uploaded file curves are optional; the Fitbit payload still returns.
      }
    }
    const response = NextResponse.json(responsePayload);
    response.headers.set(
      "Cache-Control",
      target.resource === "events"
        ? "no-store"
        : "private, max-age=60, stale-while-revalidate=300",
    );
    response.headers.set("Vary", "Cookie");
    if (refreshed) {
      await setRefreshedFitbitSession(response, session, refreshed);
    }
    return response;
  } catch (error) {
    return fitbitErrorResponse(error);
  }
}

/** COROS-backed reads. Uploaded activity files still add curves. */
async function corosRead(
  request: NextRequest,
  session: RouteSession,
  target: NonNullable<ReturnType<typeof resolveProxyTarget>>,
  path: string[],
): Promise<NextResponse> {
  const connection = getCorosConnection(session);
  if (!connection) {
    return jsonError(409, "intervals_not_connected", "Connect COROS to use this page.");
  }
  const account = session.account;
  try {
    const { accessToken, refreshed } = await ensureCorosTokens(connection);
    const load = () =>
      buildCorosProxyPayload(
        target,
        path,
        {
          accessToken,
          mcpUrl: connection.mcpUrl,
          accountName: account?.displayName ?? null,
          loadAccountEvents: account
            ? () => listAccountEvents(account.id, 1_000)
            : undefined,
        },
        { bypassCache: wantsFreshData(request) },
      );
    // Saved account events change on every edit, so they are never cached.
    const cacheable = isServerCacheEnabled() && target.resource !== "events";
    const payload = (cacheable
      ? await intervalsResponseCache.getOrLoad(
          intervalsCacheKey(session.sid, `coros:${path.join("/")}`, target.query),
          intervalsCacheTtlMs(target.resource),
          load,
          { bypass: wantsFreshData(request) },
        )
      : await load()) as Record<string, unknown> | null;
    if (!payload) {
      return jsonError(404, "not_found", "COROS has no data for this item.");
    }
    // Name, description, and effort edits on COROS activities live in the
    // account because COROS MCP does not write them back.
    if (target.resource === "activityDetail") {
      await applyAccountActivityMeta(payload, account, path[1] ?? "");
    }
    // Uploaded activity files add their best efforts to the curve list.
    let responsePayload: Record<string, unknown> = await applyStatEditsToPayload(
      payload,
      target.resource,
      account,
      path[1] ?? "",
    );
    const curve = curveRequest(target);
    if (curve && account) {
      try {
        const fileCurves = await uploadedFileCurves(
          account.id,
          curve,
          request.signal,
        );
        if (fileCurves.length > 0) {
          const existing = Array.isArray(payload.curves)
            ? (payload.curves as AthleteCurve[])
            : [];
          responsePayload = {
            ...payload,
            curves: combineCurveSets(curve.kind, existing, fileCurves),
          };
        }
      } catch {
        // Uploaded file curves are optional; the COROS payload still returns.
      }
    }
    const response = NextResponse.json(responsePayload);
    response.headers.set(
      "Cache-Control",
      target.resource === "events"
        ? "no-store"
        : "private, max-age=60, stale-while-revalidate=300",
    );
    response.headers.set("Vary", "Cookie");
    if (refreshed) {
      await setRefreshedCorosSession(response, session, refreshed);
    }
    return response;
  } catch (error) {
    return corosErrorResponse(error);
  }
}

/** Wahoo-backed reads from workout summaries imported by the webhook. */
async function wahooRead(
  session: RouteSession,
  target: NonNullable<ReturnType<typeof resolveProxyTarget>>,
  path: string[],
): Promise<NextResponse> {
  const account = session.account;
  if (!account) {
    return jsonError(
      409,
      "account_required",
      "Sign in to your zone2 account to see Wahoo activities.",
    );
  }
  try {
    const payload = await buildWahooProxyPayload(target, path, {
      accountId: account.id,
      accountName: account.displayName,
      loadAccountEvents: () => listAccountEvents(account.id, 1_000),
    });
    if (!payload) {
      return jsonError(404, "not_found", "Wahoo has no data for this item.");
    }
    if (target.resource === "activityDetail") {
      await applyAccountActivityMeta(payload, account, path[1] ?? "");
    }
    const responsePayload = await applyStatEditsToPayload(
      payload,
      target.resource,
      account,
      path[1] ?? "",
    );
    const response = NextResponse.json(responsePayload);
    response.headers.set(
      "Cache-Control",
      target.resource === "events"
        ? "no-store"
        : "private, max-age=60, stale-while-revalidate=300",
    );
    response.headers.set("Vary", "Cookie");
    return response;
  } catch (error) {
    if (
      error instanceof ActivityStoreError ||
      error instanceof ActivityStorageError
    ) {
      return jsonError(error.status, error.code, error.message);
    }
    return jsonError(
      502,
      "storage_error",
      "Your Wahoo activities could not be read. Try again.",
    );
  }
}

/** Polar, Suunto, Withings, Oura, and WHOOP reads from synced storage. */
async function wearableRead(
  session: RouteSession,
  target: NonNullable<ReturnType<typeof resolveProxyTarget>>,
  path: string[],
): Promise<NextResponse> {
  const account = session.account;
  if (!account) {
    return jsonError(
      409,
      "account_required",
      "Sign in to your zone2 account to see wearable data.",
    );
  }
  try {
    const payload = await buildWearableProxyPayload(target, path, {
      accountId: account.id,
      accountName: account.displayName,
      loadAccountEvents: () => listAccountEvents(account.id, 1_000),
    });
    if (!payload) {
      return jsonError(404, "not_found", "This wearable has no data for this item.");
    }
    if (target.resource === "activityDetail") {
      await applyAccountActivityMeta(payload, account, path[1] ?? "");
    }
    const responsePayload = await applyStatEditsToPayload(
      payload,
      target.resource,
      account,
      path[1] ?? "",
    );
    const response = NextResponse.json(responsePayload);
    response.headers.set(
      "Cache-Control",
      target.resource === "events"
        ? "no-store"
        : "private, max-age=60, stale-while-revalidate=300",
    );
    response.headers.set("Vary", "Cookie");
    return response;
  } catch {
    return jsonError(
      502,
      "storage_error",
      "Your wearable data could not be read. Try again.",
    );
  }
}

/** Calendar events for Garmin-only and Fitbit-only sessions live in the signed-in account. */
async function handleAccountEventMutation(
  session: RouteSession,
  target: NonNullable<ReturnType<typeof resolveEventMutationTarget>>,
  input:
    | { kind: "full"; data: EventWriteInput }
    | { kind: "reschedule"; data: EventRescheduleInput }
    | null,
): Promise<NextResponse> {
  const account = session.account;
  if (!account) {
    return jsonError(
      409,
      "intervals_not_connected",
      "Sign in to a zone2 account to save calendar events, or connect intervals.icu.",
    );
  }
  try {
    if (target.method === "DELETE") {
      if (target.eventId) await deleteAccountEvent(account.id, target.eventId);
      return noStoreJson({ ok: true });
    }
    if (!input) throw new IntervalsRequestError("invalid_response");

    let existing: CalendarEventSummary | null = null;
    if (target.eventId) {
      const events = await listAccountEvents(account.id, 1_000);
      existing = events.find((event) => event.id === target.eventId) ?? null;
      if (!existing) {
        return jsonError(404, "not_found", "This event no longer exists.");
      }
    }
    const id =
      target.eventId ??
      String(Date.now() * 100 + Math.floor(Math.random() * 100));
    const upstream =
      input.kind === "full"
        ? toUpstreamEventPayload(input.data, existing ? "update" : "create")
        : toUpstreamReschedulePayload(input.data);
    const base: Record<string, unknown> = existing
      ? {
          start_date_local: existing.startDateLocal,
          end_date_local: existing.endDateLocal,
          category: existing.category,
          type: existing.type,
          name: existing.name,
          description: existing.description,
          moving_time: existing.plannedTimeSeconds,
          distance: existing.plannedDistanceMeters,
          icu_training_load: existing.plannedLoad,
        }
      : {};
    const event = toPublicEvent({ ...base, ...upstream, id });
    if (!event) throw new IntervalsRequestError("invalid_response");
    await saveAccountEvent(account.id, event);
    return noStoreJson({ event });
  } catch (error) {
    return proxyErrorResponse(error);
  }
}

export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await authenticate(request);
  if (!auth.ok) return auth.response;
  const { session } = auth;

  const limit = proxyRateLimiter.check(session.sid);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  const { path } = await context.params;
  const target = resolveProxyTarget(
    request.method,
    path,
    session,
    request.nextUrl.searchParams,
  );
  if (!target) {
    return jsonError(404, "not_found", "This endpoint is not available.");
  }

  if (session.demo) {
    const payload = buildDemoProxyPayload(
      target,
      session.demoDate ?? demoTodayKey(),
    );
    if (!payload) {
      return jsonError(404, "not_found", "This endpoint is not available.");
    }
    return noStoreJson(payload);
  }

  if (session.filesOnly) {
    const curve = curveRequest(target);
    if (!curve || !session.account) {
      return jsonError(
        409,
        "intervals_not_connected",
        "Connect intervals.icu, Garmin, or Fitbit to use this page.",
      );
    }
    try {
      const curves = await uploadedFileCurves(
        session.account.id,
        curve,
        request.signal,
      );
      const response = NextResponse.json({ curves });
      response.headers.set(
        "Cache-Control",
        "private, max-age=60, stale-while-revalidate=300",
      );
      response.headers.set("Vary", "Cookie");
      return response;
    } catch (error) {
      if (
        error instanceof ActivityStoreError ||
        error instanceof ActivityStorageError
      ) {
        return jsonError(error.status, error.code, error.message);
      }
      return jsonError(
        502,
        "storage_error",
        "Your uploaded activity files could not be read. Try again.",
      );
    }
  }

  if (session.garminOnly) {
    return garminRead(request, session, target, path);
  }

  if (session.fitbitOnly) {
    return fitbitRead(request, session, target, path);
  }

  if (session.corosOnly) {
    return corosRead(request, session, target, path);
  }

  if (session.wahooOnly) {
    return wahooRead(session, target, path);
  }

  if (session.wearableOnly) {
    return wearableRead(session, target, path);
  }

  try {
    const loadUpstream = () =>
      target.resource === "activityStreams"
        ? fetchIntervalsActivityStreams(target.upstreamPath, session.apiKey)
        : intervalsGet(target.upstreamPath, session.apiKey, {
            query: target.query,
          });
    let upstreamError: unknown = null;
    let raw: unknown = null;
    try {
      raw = isServerCacheEnabled()
        ? await intervalsResponseCache.getOrLoad(
            intervalsCacheKey(session.sid, target.upstreamPath, target.query),
            intervalsCacheTtlMs(target.resource),
            loadUpstream,
            { bypass: wantsFreshData(request) },
          )
        : await loadUpstream();
    } catch (error) {
      // Curves can also come from Garmin streams or uploaded activity files,
      // so an intervals.icu failure does not fail the request when either
      // source is available.
      if (
        target.resource !== "athleteCurves" ||
        (!session.garminApiKey && !session.account)
      ) {
        throw error;
      }
      upstreamError = error;
    }

    let payload: Record<string, unknown>;
    switch (target.resource) {
      case "athlete": {
        const athlete = toPublicAthlete(raw);
        if (!athlete) throw new IntervalsRequestError("invalid_response");
        payload = { athlete };
        break;
      }
      case "activities": {
        const activities = toPublicActivities(raw);
        if (!activities) throw new IntervalsRequestError("invalid_response");
        payload = { activities };
        break;
      }
      case "events": {
        const events = toPublicEvents(raw);
        if (!events) throw new IntervalsRequestError("invalid_response");
        payload = { events };
        break;
      }
      case "wellness": {
        const wellness = toPublicWellness(raw);
        if (raw !== null && !wellness) {
          throw new IntervalsRequestError("invalid_response");
        }
        payload = { wellness };
        break;
      }
      case "wellnessRange": {
        const wellness = toPublicWellnessList(raw);
        if (!wellness) throw new IntervalsRequestError("invalid_response");
        payload = { wellness };
        break;
      }
      case "activityZones": {
        const activities = toPublicActivityZoneSummaries(raw);
        if (!activities) throw new IntervalsRequestError("invalid_response");
        payload = { activities };
        break;
      }
      case "sportSettings": {
        const sportSettings = toPublicSportSettings(raw);
        if (!sportSettings) throw new IntervalsRequestError("invalid_response");
        payload = { sportSettings };
        break;
      }
      case "athleteCurves": {
        const curve = curveRequest(target);
        if (!curve) throw new IntervalsRequestError("invalid_response");
        const curveKind = curve.kind;
        let curves = upstreamError
          ? []
          : toPublicAthleteCurves(raw, curveKind);
        if (!curves) throw new IntervalsRequestError("invalid_response");
        // Garmin can compute the curve from its own streams. Use it when
        // intervals.icu has no curve for the period or cannot be reached.
        if (curves.length === 0 && session.garminApiKey) {
          try {
            const garmin = await buildGarminProxyPayload(
              target,
              path,
              { apiKey: session.garminApiKey },
              { signal: request.signal },
            );
            const computed = garmin?.curves;
            if (Array.isArray(computed) && computed.length > 0) {
              curves = computed as AthleteCurve[];
            }
          } catch {
            // Fall through to the intervals.icu result or error.
          }
        }
        // Uploaded activity files add their best efforts to the curve.
        if (session.account) {
          try {
            const fileCurves = await uploadedFileCurves(
              session.account.id,
              curve,
              request.signal,
            );
            curves = combineCurveSets(curveKind, curves, fileCurves);
          } catch {
            // Keep whatever intervals.icu or Garmin returned.
          }
        }
        if (curves.length === 0 && upstreamError) throw upstreamError;
        payload = { curves };
        break;
      }
      case "activitiesAround": {
        const activities = toPublicActivities(raw);
        if (!activities) throw new IntervalsRequestError("invalid_response");
        payload = { activities };
        break;
      }
      case "activityDetail": {
        // The route id was already validated by the proxy policy.
        const activity = toPublicActivityDetail(raw, path[1]);
        if (!activity) throw new IntervalsRequestError("invalid_response");
        payload = { activity };
        break;
      }
      case "activityIntervals": {
        const intervals = toPublicIntervals(raw);
        if (!intervals) throw new IntervalsRequestError("invalid_response");
        payload = { intervals };
        break;
      }
      case "activityStreams": {
        const streams = toPublicActivityStreams(raw);
        if (!streams) throw new IntervalsRequestError("invalid_response");
        payload = { streams };
        break;
      }
    }

    payload = await applyStatEditsToPayload(
      payload,
      target.resource,
      session.account,
      path[1] ?? "",
    );

    const response = NextResponse.json(payload);
    response.headers.set(
      "Cache-Control",
      "private, max-age=60, stale-while-revalidate=300",
    );
    response.headers.set("Vary", "Cookie");
    return response;
  } catch (error) {
    return proxyErrorResponse(error);
  }
}

async function handleEventMutation(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }

  const auth = await authenticate(request);
  if (!auth.ok) return auth.response;
  const { session } = auth;
  if (session.demo) return demoReadOnlyResponse();

  const readLimit = proxyRateLimiter.check(session.sid);
  if (!readLimit.allowed) return rateLimitResponse(readLimit.retryAfterSeconds);
  const writeLimit = eventWriteRateLimiter.check(session.sid);
  if (!writeLimit.allowed) {
    return rateLimitResponse(writeLimit.retryAfterSeconds);
  }

  const { path } = await context.params;
  const target = resolveEventMutationTarget(
    request.method,
    path,
    session,
    request.nextUrl.searchParams,
  );
  if (!target) {
    return jsonError(404, "not_found", "This endpoint is not available.");
  }

  let input:
    | { kind: "full"; data: EventWriteInput }
    | { kind: "reschedule"; data: EventRescheduleInput }
    | null = null;

  if (target.method === "POST" || target.method === "PUT") {
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.body;

    if (target.method === "POST") {
      const parsed = eventWriteSchema.safeParse(body);
      if (!parsed.success) return validationFailure(parsed.error);
      input = { kind: "full", data: parsed.data };
    } else {
      const isRecord =
        body !== null && typeof body === "object" && !Array.isArray(body);
      const rescheduleShape =
        isRecord &&
        Object.keys(body).every(
          (key) => key === "startDateLocal" || key === "endDateLocal",
        );
      if (rescheduleShape) {
        const parsed = eventRescheduleSchema.safeParse(body);
        if (!parsed.success) return validationFailure(parsed.error);
        input = { kind: "reschedule", data: parsed.data };
      } else {
        const parsed = eventWriteSchema.safeParse(body);
        if (!parsed.success) return validationFailure(parsed.error);
        input = { kind: "full", data: parsed.data };
      }
    }
  }

  if (session.garminOnly || session.fitbitOnly || session.corosOnly || session.wahooOnly || session.wearableOnly) {
    return handleAccountEventMutation(session, target, input);
  }

  try {
    if (target.method === "DELETE") {
      await intervalsWrite("DELETE", target.upstreamPath, session.apiKey, {
        signal: request.signal,
      });
      if (isServerCacheEnabled()) clearIntervalsSessionCache(session.sid);
      // Mirror the deletion to the account's saved calendar events.
      const eventId = path[3];
      if (session.account && eventId) {
        await deleteAccountEvent(session.account.id, eventId).catch(
          () => undefined,
        );
      }
      return noStoreJson({ ok: true });
    }

    if (!input) throw new IntervalsRequestError("invalid_response");
    const payload =
      input.kind === "full"
        ? toUpstreamEventPayload(
            input.data,
            target.method === "POST" ? "create" : "update",
          )
        : toUpstreamReschedulePayload(input.data);

    const raw = await intervalsWrite(
      target.method,
      target.upstreamPath,
      session.apiKey,
      {
        signal: request.signal,
        query: target.query,
        body: payload,
      },
    );
    const event = toPublicEvent(raw);
    if (!event) throw new IntervalsRequestError("invalid_response");
    if (isServerCacheEnabled()) clearIntervalsSessionCache(session.sid);
    // Keep a copy of every added or edited event in the signed-in account.
    if (session.account) {
      await saveAccountEvent(session.account.id, event).catch(() => undefined);
    }
    return noStoreJson({ event });
  } catch (error) {
    return proxyErrorResponse(error);
  }
}

type ActivityAuth = { session: RouteSession } | { response: NextResponse };

async function authorizeActivityWrite(
  request: NextRequest,
): Promise<ActivityAuth> {
  if (!isSameOriginRequest(request)) {
    return {
      response: jsonError(403, "forbidden", "This request came from another site."),
    };
  }

  const auth = await authenticate(request);
  if (!auth.ok) return { response: auth.response };
  const { session } = auth;

  const readLimit = proxyRateLimiter.check(session.sid);
  if (!readLimit.allowed) {
    return { response: rateLimitResponse(readLimit.retryAfterSeconds) };
  }
  const writeLimit = eventWriteRateLimiter.check(session.sid);
  if (!writeLimit.allowed) {
    return { response: rateLimitResponse(writeLimit.retryAfterSeconds) };
  }
  return { session };
}

function isUploadedFile(value: FormDataEntryValue | null): value is File {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as File).name === "string" &&
    typeof (value as File).size === "number" &&
    typeof (value as File).arrayBuffer === "function"
  );
}

function cleanUploadText(
  value: FormDataEntryValue | null,
  maxLength: number,
  label: string,
): { ok: true; value: string | null } | { ok: false; message: string } {
  if (value === null) return { ok: true, value: null };
  if (typeof value !== "string") {
    return { ok: false, message: `The ${label} field must be text.` };
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    return {
      ok: false,
      message: `Keep the ${label} to ${maxLength.toLocaleString("en-US")} characters or fewer.`,
    };
  }
  return { ok: true, value: trimmed.length > 0 ? trimmed : null };
}

/**
 * Read a multipart body with a hard byte cap, even when the request has no
 * Content-Length header. Returns null when the body is too large or invalid.
 */
async function readLimitedFormData(
  request: NextRequest,
  maxBytes: number,
): Promise<{ form: FormData } | { tooLarge: true } | null> {
  const contentType = request.headers.get("content-type");
  const body = request.body;
  if (!contentType || !body) return null;

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { tooLarge: true };
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const form = await new Response(merged, {
      headers: { "content-type": contentType },
    }).formData();
    return { form };
  } catch {
    return null;
  }
}

/** Rename an activity or change its description and effort fields. */
async function handleActivityUpdate(
  request: NextRequest,
  activityId: string,
): Promise<NextResponse> {
  if ([...request.nextUrl.searchParams.keys()].length > 0) {
    return jsonError(404, "not_found", "This endpoint is not available.");
  }
  const authorized = await authorizeActivityWrite(request);
  if ("response" in authorized) return authorized.response;
  const { session } = authorized;
  if (session.demo) return demoReadOnlyResponse();

  const parsedBody = await readJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = activityEditSchema.safeParse(parsedBody.body);
  if (!parsed.success) return validationFailure(parsed.error);

  const {
    name,
    description: rawDescription,
    rpe,
    feel,
    carbsUsedGrams,
    carbsIngestedGrams,
    stats,
  } = parsed.data;
  const description = normalizeActivityDescription(rawDescription);
  // Stat edits live in the zone2 account for every source, because
  // intervals.icu cannot change most of them and Garmin and Fitbit are
  // read-only.
  const statEdits = stats !== undefined ? parseActivityStatEdits(stats) : undefined;
  if (stats !== undefined) {
    if (!session.account) {
      return jsonError(
        409,
        "account_required",
        "Sign in to your zone2 account to edit activity stats.",
      );
    }
    try {
      await saveActivityStatEdits({
        accountId: session.account.id,
        activityId,
        edits: statEdits ?? {},
      });
    } catch (error) {
      return proxyErrorResponse(error);
    }
  }
  const statFields = stats !== undefined ? { stats: statEdits ?? null } : {};
  // Only keys present in the request are echoed or written.
  const effortFields = {
    ...(rpe !== undefined ? { rpe } : {}),
    ...(feel !== undefined ? { feel } : {}),
    ...(carbsUsedGrams !== undefined ? { carbsUsedGrams } : {}),
    ...(carbsIngestedGrams !== undefined ? { carbsIngestedGrams } : {}),
  };

  if (session.garminOnly || session.fitbitOnly || session.corosOnly || session.wahooOnly || session.wearableOnly) {
    if (!session.account) {
      return jsonError(
        409,
        "account_required",
        "Sign in to your zone2 account to edit Garmin, Fitbit, COROS, or Wahoo activities.",
      );
    }
    try {
      await saveActivityMeta({
        accountId: session.account.id,
        activityId,
        title: name,
        description,
        ...effortFields,
      });
      return noStoreJson({
        ok: true,
        name,
        description,
        ...effortFields,
        ...statFields,
      });
    } catch (error) {
      return proxyErrorResponse(error);
    }
  }

  try {
    const body: Record<string, string | number> = {
      name,
      description: description ?? "",
    };
    // intervals.icu clears numeric activity fields when they are set to -1.
    if (rpe !== undefined) body.icu_rpe = rpe ?? -1;
    if (feel !== undefined) body.feel = feel ?? -1;
    if (carbsUsedGrams !== undefined) body.carbs_used = carbsUsedGrams ?? -1;
    if (carbsIngestedGrams !== undefined) {
      body.carbs_ingested = carbsIngestedGrams ?? -1;
    }
    const raw = await intervalsWrite(
      "PUT",
      `/activity/${activityId}`,
      session.apiKey,
      {
        body,
        signal: request.signal,
      },
    );
    if (isServerCacheEnabled()) clearIntervalsSessionCache(session.sid);
    const upstream = toPublicActivityDetail(raw, activityId);
    const savedEdits =
      stats !== undefined
        ? statEdits
        : session.account
          ? await getActivityStatEdits(session.account.id, activityId).catch(
              () => null,
            )
          : null;
    const activity = upstream
      ? applyActivityStatEdits(upstream, savedEdits ?? null)
      : null;
    return noStoreJson({
      ok: true,
      name: activity?.name ?? name,
      description: activity ? activity.description : description,
      ...effortFields,
      ...statFields,
      ...(activity ? { activity } : {}),
    });
  } catch (error) {
    if (error instanceof IntervalsRequestError && error.status === 400) {
      return jsonError(
        400,
        "validation_error",
        "intervals.icu did not accept this edit. Strava activities cannot be changed there.",
      );
    }
    return proxyErrorResponse(error);
  }
}

/**
 * Upload an activity file (FIT, TCX, GPX, or ZIP) for the session athlete.
 * The browser sends multipart form data; the file is forwarded to
 * intervals.icu as multipart/form-data and the API key stays on the server.
 */
async function handleActivityUpload(
  request: NextRequest,
): Promise<NextResponse> {
  if ([...request.nextUrl.searchParams.keys()].length > 0) {
    return jsonError(404, "not_found", "This endpoint is not available.");
  }
  const authorized = await authorizeActivityWrite(request);
  if ("response" in authorized) return authorized.response;
  const { session } = authorized;
  if (session.demo) return demoReadOnlyResponse();
  if (session.garminOnly || session.fitbitOnly || session.corosOnly || session.wahooOnly || session.wearableOnly) return garminUploadResponse();

  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("multipart/form-data")) {
    return jsonError(
      415,
      "validation_error",
      "Upload an activity file as form data.",
    );
  }

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (
    Number.isFinite(declaredLength) &&
    declaredLength > MAX_UPLOAD_BODY_LENGTH
  ) {
    return jsonError(
      413,
      "validation_error",
      `The file is too large. Use a file up to ${ACTIVITY_UPLOAD_MAX_LABEL}.`,
      { field: "file" },
    );
  }

  const parsedForm = await readLimitedFormData(
    request,
    MAX_UPLOAD_BODY_LENGTH,
  );
  if (parsedForm === null) {
    return jsonError(
      400,
      "validation_error",
      "Could not read the uploaded file.",
      { field: "file" },
    );
  }
  if ("tooLarge" in parsedForm) {
    return jsonError(
      413,
      "validation_error",
      `The file is too large. Use a file up to ${ACTIVITY_UPLOAD_MAX_LABEL}.`,
      { field: "file" },
    );
  }
  const { form } = parsedForm;

  const fileEntry = form.get("file");
  if (!isUploadedFile(fileEntry)) {
    return jsonError(400, "validation_error", "Choose an activity file to upload.", {
      field: "file",
    });
  }
  const fileError = validateActivityUploadFile({
    name: fileEntry.name,
    size: fileEntry.size,
  });
  if (fileError) {
    return jsonError(400, "validation_error", fileError, { field: "file" });
  }

  const name = cleanUploadText(form.get("name"), 160, "name");
  if (!name.ok) {
    return jsonError(400, "validation_error", name.message, { field: "name" });
  }
  const description = cleanUploadText(
    form.get("description"),
    1000,
    "description",
  );
  if (!description.ok) {
    return jsonError(400, "validation_error", description.message, {
      field: "description",
    });
  }

  const query: Record<string, string> = {};
  if (name.value !== null) query.name = name.value;
  if (description.value !== null) query.description = description.value;

  try {
    await intervalsUpload(
      `/athlete/${session.athleteId}/activities`,
      session.apiKey,
      {
        file: fileEntry,
        filename: fileEntry.name,
        query: Object.keys(query).length > 0 ? query : undefined,
        signal: request.signal,
      },
    );
    if (isServerCacheEnabled()) clearIntervalsSessionCache(session.sid);
    return noStoreJson({ ok: true });
  } catch (error) {
    return proxyErrorResponse(error);
  }
}

/** Create a manual activity for the session athlete. */
async function handleManualActivity(
  request: NextRequest,
): Promise<NextResponse> {
  if ([...request.nextUrl.searchParams.keys()].length > 0) {
    return jsonError(404, "not_found", "This endpoint is not available.");
  }
  const authorized = await authorizeActivityWrite(request);
  if ("response" in authorized) return authorized.response;
  const { session } = authorized;
  if (session.demo) return demoReadOnlyResponse();
  if (session.garminOnly || session.fitbitOnly || session.corosOnly || session.wahooOnly || session.wearableOnly) return garminUploadResponse();

  const parsedBody = await readJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = manualActivityWriteSchema.safeParse(parsedBody.body);
  if (!parsed.success) return validationFailure(parsed.error);

  try {
    const raw = await intervalsWrite(
      "POST",
      `/athlete/${session.athleteId}/activities/manual`,
      session.apiKey,
      {
        signal: request.signal,
        body: toUpstreamManualActivityPayload(parsed.data),
      },
    );
    const activities = toPublicActivities(Array.isArray(raw) ? raw : [raw]);
    if (!activities) throw new IntervalsRequestError("invalid_response");
    if (isServerCacheEnabled()) clearIntervalsSessionCache(session.sid);
    return noStoreJson({ ok: true, activities });
  } catch (error) {
    return proxyErrorResponse(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  const isAthleteRoute =
    path.length >= 3 &&
    path[0] === "athlete" &&
    path[1] === "0" &&
    path[2] === "activities";
  if (isAthleteRoute && path.length === 3) {
    return handleActivityUpload(request);
  }
  if (isAthleteRoute && path.length === 4 && path[3] === "manual") {
    return handleManualActivity(request);
  }
  return handleEventMutation(request, context);
}

export async function PUT(request: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  if (path.length === 2 && path[0] === "activity" && isValidActivityId(path[1])) {
    return handleActivityUpdate(request, path[1]);
  }
  return handleEventMutation(request, context);
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  return handleEventMutation(request, context);
}
