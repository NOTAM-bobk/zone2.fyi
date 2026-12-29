import {
  keysFromSession,
  saveStoredConnectionKeys,
} from "@/lib/account/connections";
import { corosFailure } from "@/lib/coros/errors";
import { buildCorosProxyPayload } from "@/lib/coros/proxy";
import {
  ensureCorosTokens,
  getCorosConnection,
  hasCorosAccount,
} from "@/lib/coros/session";
import { fitbitFailure } from "@/lib/fitbit/errors";
import { buildFitbitProxyPayload } from "@/lib/fitbit/proxy";
import {
  ensureFitbitTokens,
  getFitbitConnection,
  hasFitbitAccount,
} from "@/lib/fitbit/session";
import { garminProxyFailure } from "@/lib/garmin/errors";
import { buildGarminProxyPayload } from "@/lib/garmin/proxy";
import { proxyFailure } from "@/lib/intervals/errors";
import { WELLNESS_RANGE_FIELDS } from "@/lib/intervals/proxy-policy";
import {
  toPublicActivities,
  toPublicWellnessList,
} from "@/lib/intervals/sanitize";
import { IntervalsRequestError, intervalsGet } from "@/lib/intervals/server";
import type {
  ActivitySummary,
  WellnessDay,
} from "@/lib/intervals/types";
import { DEFAULT_API_SCOPES } from "@/lib/public-api/scopes";
import type { SessionPayload } from "@/lib/session";

export const PUBLIC_RANGE_DEFAULT_DAYS = 30;
export const PUBLIC_RANGE_MAX_DAYS = 366;
export const ACTIVITIES_DEFAULT_LIMIT = 100;
export const ACTIVITIES_MAX_LIMIT = 500;

export class PublicApiDataError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "PublicApiDataError";
  }
}

export type PublicApiRange = {
  oldest: string;
  newest: string;
};

function dateKeyUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isValidDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && dateKeyUtc(parsed) === value;
}

function shiftDateKey(key: string, days: number): string {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return dateKeyUtc(date);
}

/**
 * Validate oldest/newest date query parameters. Defaults to the last 30 days
 * (UTC) and allows at most 366 days per request.
 */
export function parsePublicApiRange(
  query: URLSearchParams,
  now: Date = new Date(),
): { ok: true; range: PublicApiRange } | { ok: false; message: string; field: string } {
  const rawNewest = query.get("newest")?.trim() || "";
  const rawOldest = query.get("oldest")?.trim() || "";
  const newest = rawNewest || dateKeyUtc(now);
  if (!isValidDateKey(newest)) {
    return {
      ok: false,
      field: "newest",
      message: "Use a date like 2026-12-27 for newest.",
    };
  }
  const oldest =
    rawOldest || shiftDateKey(newest, -(PUBLIC_RANGE_DEFAULT_DAYS - 1));
  if (!isValidDateKey(oldest)) {
    return {
      ok: false,
      field: "oldest",
      message: "Use a date like 2026-12-27 for oldest.",
    };
  }
  if (oldest > newest) {
    return {
      ok: false,
      field: "oldest",
      message: "oldest must be on or before newest.",
    };
  }
  const start = new Date(`${oldest}T00:00:00Z`).getTime();
  const end = new Date(`${newest}T00:00:00Z`).getTime();
  const days = Math.round((end - start) / 86_400_000) + 1;
  if (days > PUBLIC_RANGE_MAX_DAYS) {
    return {
      ok: false,
      field: "oldest",
      message: `Ask for at most ${PUBLIC_RANGE_MAX_DAYS} days per request.`,
    };
  }
  return { ok: true, range: { oldest, newest } };
}

/** Validate the limit query parameter for the activities endpoint. */
export function parsePublicApiLimit(
  query: URLSearchParams,
): { ok: true; limit: number } | { ok: false; message: string } {
  const raw = query.get("limit");
  if (raw === null || raw.trim() === "") {
    return { ok: true, limit: ACTIVITIES_DEFAULT_LIMIT };
  }
  if (!/^\d{1,4}$/.test(raw.trim())) {
    return {
      ok: false,
      message: `limit must be a whole number from 1 to ${ACTIVITIES_MAX_LIMIT}.`,
    };
  }
  const limit = Number(raw.trim());
  if (limit < 1 || limit > ACTIVITIES_MAX_LIMIT) {
    return {
      ok: false,
      message: `limit must be a whole number from 1 to ${ACTIVITIES_MAX_LIMIT}.`,
    };
  }
  return { ok: true, limit };
}

export type PublicApiSource = "intervals" | "garmin" | "fitbit" | "coros";

function resolveSource(session: SessionPayload): PublicApiSource {
  if (session.apiKey && session.athleteId) return "intervals";
  if (session.garminApiKey) return "garmin";
  if (hasFitbitAccount(session)) return "fitbit";
  if (hasCorosAccount(session)) return "coros";
  throw new PublicApiDataError(
    409,
    "source_not_connected",
    "Connect intervals.icu, Garmin Connect, Fitbit, or COROS in Settings to use this endpoint.",
  );
}

function targetFor(resource: "activities" | "wellnessRange", range: PublicApiRange) {
  return {
    resource,
    upstreamPath: `/athlete/0/${resource === "activities" ? "activities" : "wellness"}`,
    query: { oldest: range.oldest, newest: range.newest },
  };
}

function failureToError(failure: {
  status: number;
  code: string;
  message: string;
  retryAfterSeconds?: number;
}): PublicApiDataError {
  const message =
    failure.code === "invalid_key" || failure.code === "invalid_garmin_key"
      ? "The connected data source rejected its saved key. Reconnect it in Settings."
      : failure.message;
  return new PublicApiDataError(
    failure.status,
    failure.code,
    message,
    failure.retryAfterSeconds,
  );
}

/**
 * Read activities for the account from its connected source.
 *
 * intervals.icu is used first, then Garmin Connect, then Fitbit. Every
 * response goes through the same allowlisted sanitizers the app uses.
 */
export async function fetchPublicActivities(
  session: SessionPayload,
  range: PublicApiRange,
  limit: number,
  signal?: AbortSignal,
): Promise<{ source: PublicApiSource; total: number; activities: ActivitySummary[] }> {
  const source = resolveSource(session);
  let activities: ActivitySummary[];

  if (source === "intervals") {
    try {
      const raw = await intervalsGet(
        `/athlete/${encodeURIComponent(session.athleteId ?? "")}/activities`,
        session.apiKey ?? "",
        { query: { oldest: range.oldest, newest: range.newest }, signal },
      );
      const parsed = toPublicActivities(raw);
      if (!parsed) throw new IntervalsRequestError("invalid_response");
      activities = parsed;
    } catch (error) {
      throw failureToError(proxyFailure(error));
    }
  } else if (source === "garmin") {
    try {
      const payload = await buildGarminProxyPayload(
        targetFor("activities", range),
        ["athlete", "0", "activities"],
        { apiKey: session.garminApiKey ?? "", accountName: null },
        { signal },
      );
      const list = payload?.activities;
      activities = Array.isArray(list) ? (list as ActivitySummary[]) : [];
    } catch (error) {
      throw failureToError(garminProxyFailure(error));
    }
  } else if (source === "fitbit") {
    const connection = getFitbitConnection(session);
    try {
      const { accessToken, refreshed } = await ensureFitbitTokens(connection, {
        signal,
      });
      if (refreshed && session.account) {
        await saveStoredConnectionKeys(session.account.id, {
          ...keysFromSession(session),
          fitbitAccessToken: refreshed.accessToken,
          fitbitRefreshToken: refreshed.refreshToken,
          fitbitExpiresAt: refreshed.expiresAt,
        }).catch(() => undefined);
      }
      const payload = await buildFitbitProxyPayload(
        targetFor("activities", range),
        ["athlete", "0", "activities"],
        {
          accessToken,
          accountName: session.account?.displayName ?? null,
        },
        { signal },
      );
      const list = payload?.activities;
      activities = Array.isArray(list) ? (list as ActivitySummary[]) : [];
    } catch (error) {
      throw failureToError(fitbitFailure(error));
    }
  } else {
    const connection = getCorosConnection(session);
    if (!connection) {
      throw new PublicApiDataError(
        409,
        "source_not_connected",
        "Connect COROS in Settings to use this endpoint.",
      );
    }
    try {
      const { accessToken, refreshed } = await ensureCorosTokens(connection);
      if (refreshed && session.account) {
        await saveStoredConnectionKeys(session.account.id, {
          ...keysFromSession(session),
          corosAccessToken: refreshed.accessToken,
          corosRefreshToken: refreshed.refreshToken,
          corosExpiresAt: refreshed.expiresAt,
        }).catch(() => undefined);
      }
      const payload = await buildCorosProxyPayload(
        targetFor("activities", range),
        ["athlete", "0", "activities"],
        {
          accessToken,
          mcpUrl: connection.mcpUrl,
          accountName: session.account?.displayName ?? null,
        },
      );
      const list = payload?.activities;
      activities = Array.isArray(list) ? (list as ActivitySummary[]) : [];
    } catch (error) {
      throw failureToError(corosFailure(error));
    }
  }

  activities.sort((a, b) => {
    const left = a.startDateLocal ?? a.startDate ?? "";
    const right = b.startDateLocal ?? b.startDate ?? "";
    return right.localeCompare(left);
  });
  return {
    source,
    total: activities.length,
    activities: activities.slice(0, limit),
  };
}

/** Read daily wellness records for the account from its connected source. */
export async function fetchPublicWellness(
  session: SessionPayload,
  range: PublicApiRange,
  signal?: AbortSignal,
): Promise<{ source: PublicApiSource; wellness: WellnessDay[] }> {
  const source = resolveSource(session);
  let wellness: WellnessDay[];

  if (source === "intervals") {
    try {
      const raw = await intervalsGet(
        `/athlete/${encodeURIComponent(session.athleteId ?? "")}/wellness`,
        session.apiKey ?? "",
        {
          query: {
            oldest: range.oldest,
            newest: range.newest,
            fields: WELLNESS_RANGE_FIELDS.join(","),
          },
          signal,
        },
      );
      const parsed = toPublicWellnessList(raw);
      if (!parsed) throw new IntervalsRequestError("invalid_response");
      wellness = parsed;
    } catch (error) {
      throw failureToError(proxyFailure(error));
    }
  } else if (source === "garmin") {
    try {
      const payload = await buildGarminProxyPayload(
        targetFor("wellnessRange", range),
        ["athlete", "0", "wellness"],
        { apiKey: session.garminApiKey ?? "", accountName: null },
        { signal },
      );
      const list = payload?.wellness;
      wellness = Array.isArray(list) ? (list as WellnessDay[]) : [];
    } catch (error) {
      throw failureToError(garminProxyFailure(error));
    }
  } else if (source === "fitbit") {
    const connection = getFitbitConnection(session);
    try {
      const { accessToken, refreshed } = await ensureFitbitTokens(connection, {
        signal,
      });
      if (refreshed && session.account) {
        await saveStoredConnectionKeys(session.account.id, {
          ...keysFromSession(session),
          fitbitAccessToken: refreshed.accessToken,
          fitbitRefreshToken: refreshed.refreshToken,
          fitbitExpiresAt: refreshed.expiresAt,
        }).catch(() => undefined);
      }
      const payload = await buildFitbitProxyPayload(
        targetFor("wellnessRange", range),
        ["athlete", "0", "wellness"],
        {
          accessToken,
          accountName: session.account?.displayName ?? null,
        },
        { signal },
      );
      const list = payload?.wellness;
      wellness = Array.isArray(list) ? (list as WellnessDay[]) : [];
    } catch (error) {
      throw failureToError(fitbitFailure(error));
    }
  } else {
    const connection = getCorosConnection(session);
    if (!connection) {
      throw new PublicApiDataError(
        409,
        "source_not_connected",
        "Connect COROS in Settings to use this endpoint.",
      );
    }
    try {
      const { accessToken, refreshed } = await ensureCorosTokens(connection);
      if (refreshed && session.account) {
        await saveStoredConnectionKeys(session.account.id, {
          ...keysFromSession(session),
          corosAccessToken: refreshed.accessToken,
          corosRefreshToken: refreshed.refreshToken,
          corosExpiresAt: refreshed.expiresAt,
        }).catch(() => undefined);
      }
      const payload = await buildCorosProxyPayload(
        targetFor("wellnessRange", range),
        ["athlete", "0", "wellness"],
        {
          accessToken,
          mcpUrl: connection.mcpUrl,
          accountName: session.account?.displayName ?? null,
        },
      );
      const list = payload?.wellness;
      wellness = Array.isArray(list) ? (list as WellnessDay[]) : [];
    } catch (error) {
      throw failureToError(corosFailure(error));
    }
  }

  wellness.sort((a, b) => a.date.localeCompare(b.date));
  return { source, wellness };
}

/** Default scopes for a new personal key. */
export const DEFAULT_PUBLIC_API_SCOPES = DEFAULT_API_SCOPES;
