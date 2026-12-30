import { z } from "zod";
import {
  DISPLAY_NAME_MAX,
  PUBLIC_ID_PATTERN,
  type AccountInfo,
} from "@/lib/account/rules";
import type { WearableProviderId } from "@/lib/wearables/catalog";
import {
  providersFromSession,
  type ProviderStatus,
} from "@/lib/providers";

export const SESSION_COOKIE_NAME = "splitline_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

const TOKEN_VERSION = "v1";
const TOKEN_AAD = new TextEncoder().encode("splitline.session.v1");
const HKDF_SALT = new TextEncoder().encode("splitline.session.salt.v1");
const HKDF_INFO = new TextEncoder().encode("splitline.session.key.v1");
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const INTERVALS_KEY_PATTERN = /^[\x21-\x7E]{8,256}$/;
const GARMIN_KEY_PATTERN = /^[\x21-\x7E]{8,512}$/;
const GARMIN_MCP_URL_PATTERN = /^https?:\/\/[\x21-\x7E]{1,290}$/;
const GARMIN_MCP_TOKEN_PATTERN = /^[\x21-\x7E]{8,2048}$/;
const AI_API_KEY_PATTERN = /^[\x21-\x7E]{8,300}$/;
const TODOIST_TOKEN_PATTERN = /^[\x21-\x7E]{8,512}$/;
const GOOGLE_TOKEN_PATTERN = /^[\x21-\x7E]{8,4096}$/;
const GOOGLE_CALENDAR_ID_PATTERN = /^[\x21-\x7E]{1,256}$/;
const GOOGLE_TASK_LIST_ID_PATTERN = /^[\x21-\x7E]{1,1024}$/;
const GOOGLE_TIME_ZONE_PATTERN = /^[A-Za-z0-9_+\-/]{1,64}$/;
const AI_BASE_URL_PATTERN = /^https?:\/\/[\x21-\x7E]{1,190}$/;
const AI_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,79}$/;
const ATHLETE_ID_PATTERN = /^i\d{1,12}$/;
const STRAVA_TOKEN_PATTERN = /^[\x21-\x7E]{8,512}$/;
const STRAVA_ATHLETE_ID_PATTERN = /^\d{1,20}$/;
const STRAVA_ATHLETE_NAME_PATTERN = /^[\x20-\x7E]{1,120}$/;
const STRAVA_SCOPE_PATTERN = /^[A-Za-z0-9_:, ]{0,200}$/;
const FITBIT_USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const COROS_TOKEN_PATTERN = /^[\x21-\x7E]{8,4096}$/;
const COROS_CLIENT_ID_PATTERN = /^[A-Za-z0-9._~-]{4,200}$/;
const COROS_MCP_URL_PATTERN =
  /^https:\/\/(?:mcp|mcpus|mcpeu|mcpcn)\.coros\.com\/mcp$/;
const COROS_ENDPOINT_PATTERN = /^https:\/\/[\x21-\x7E]{1,300}$/;
const COROS_SCOPE_PATTERN = /^[A-Za-z0-9_.: /-]{1,200}$/;
const WAHOO_TOKEN_PATTERN = /^[\x21-\x7E]{8,8192}$/;
const WAHOO_USER_ID_PATTERN = /^\d{1,20}$/;
const WEARABLE_TOKEN_PATTERN = /^[\x21-\x7E]{8,8192}$/;
const WEARABLE_USER_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;
const ACCOUNT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type WearableConnectionRecord = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  connectedAt: number;
  userId?: string;
};

export type WearableConnections = Partial<
  Record<WearableProviderId, WearableConnectionRecord>
>;

const wearableConnectionSchema = z
  .object({
    accessToken: z.string().regex(WEARABLE_TOKEN_PATTERN),
    refreshToken: z.string().regex(WEARABLE_TOKEN_PATTERN),
    expiresAt: z.number().int().positive(),
    connectedAt: z.number().int().positive(),
    userId: z.string().regex(WEARABLE_USER_ID_PATTERN).optional(),
  })
  .strict();

const wearablesSchema = z
  .object({
    polar: wearableConnectionSchema.optional(),
    suunto: wearableConnectionSchema.optional(),
    withings: wearableConnectionSchema.optional(),
    oura: wearableConnectionSchema.optional(),
    whoop: wearableConnectionSchema.optional(),
    concept2: wearableConnectionSchema.optional(),
  })
  .strict();

function hasWearables(value: { wearables?: WearableConnections }): boolean {
  return Boolean(
    value.wearables &&
      Object.values(value.wearables).some((entry) => entry !== undefined),
  );
}

const accountPayloadSchema = z
  .object({
    id: z.string().regex(ACCOUNT_ID_PATTERN),
    email: z.string().min(3).max(254),
    publicId: z.string().regex(PUBLIC_ID_PATTERN),
    displayName: z.string().max(DISPLAY_NAME_MAX),
    namePublic: z.boolean(),
  })
  .strict();

/**
 * Production deployments should set SESSION_SECRET (32+ characters) so cookies
 * are encrypted with a private key. When Supabase storage is configured, the
 * service role key provides a private fallback. Local development and tests
 * without either fall back to the built-in key so the app runs without hosting
 * secrets.
 */
const BUILT_IN_KEY_MATERIAL =
  "splitline.session.built-in-key.v1.2f6c1d8e4b9a7c3e5d0f9a1b6c8e2d4f";
const MIN_OVERRIDE_SECRET_LENGTH = 32;

const sessionPayloadSchema = z
  .object({
    v: z.literal(1),
    sid: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
    account: accountPayloadSchema.optional(),
    /** True when the person chose to keep connection keys on this device only. */
    keyStore: z.literal("local").optional(),
    /** True when this cookie already reflects the keys stored on the account. */
    keysSynced: z.literal(true).optional(),
    apiKey: z.string().regex(INTERVALS_KEY_PATTERN).optional(),
    athleteId: z.string().regex(ATHLETE_ID_PATTERN).optional(),
    garminApiKey: z.string().regex(GARMIN_KEY_PATTERN).optional(),
    garminMcpUrl: z.string().regex(GARMIN_MCP_URL_PATTERN).optional(),
    garminMcpToken: z.string().regex(GARMIN_MCP_TOKEN_PATTERN).optional(),
    stravaAccessToken: z.string().regex(STRAVA_TOKEN_PATTERN).optional(),
    stravaRefreshToken: z.string().regex(STRAVA_TOKEN_PATTERN).optional(),
    stravaExpiresAt: z.number().int().positive().optional(),
    stravaAthleteId: z.string().regex(STRAVA_ATHLETE_ID_PATTERN).optional(),
    stravaAthleteName: z.string().regex(STRAVA_ATHLETE_NAME_PATTERN).optional(),
    stravaConnectedAt: z.number().int().positive().optional(),
    stravaScope: z.string().regex(STRAVA_SCOPE_PATTERN).optional(),
    aiApiKey: z.string().regex(AI_API_KEY_PATTERN).optional(),
    aiBaseUrl: z.string().regex(AI_BASE_URL_PATTERN).optional(),
    aiModel: z.string().regex(AI_MODEL_PATTERN).optional(),
    todoistApiKey: z.string().regex(TODOIST_TOKEN_PATTERN).optional(),
    googleTasksAccessToken: z.string().regex(GOOGLE_TOKEN_PATTERN).optional(),
    googleTasksRefreshToken: z.string().regex(GOOGLE_TOKEN_PATTERN).optional(),
    googleTasksExpiresAt: z.number().int().positive().optional(),
    googleTasksConnectedAt: z.number().int().positive().optional(),
    googleCalendarAccessToken: z.string().regex(GOOGLE_TOKEN_PATTERN).optional(),
    googleCalendarRefreshToken: z.string().regex(GOOGLE_TOKEN_PATTERN).optional(),
    googleCalendarExpiresAt: z.number().int().positive().optional(),
    googleCalendarConnectedAt: z.number().int().positive().optional(),
    googleCalendarId: z.string().regex(GOOGLE_CALENDAR_ID_PATTERN).optional(),
    googleTaskListId: z.string().regex(GOOGLE_TASK_LIST_ID_PATTERN).optional(),
    googleTimeZone: z.string().regex(GOOGLE_TIME_ZONE_PATTERN).optional(),
    fitbitAccessToken: z.string().regex(GOOGLE_TOKEN_PATTERN).optional(),
    fitbitRefreshToken: z.string().regex(GOOGLE_TOKEN_PATTERN).optional(),
    fitbitExpiresAt: z.number().int().positive().optional(),
    fitbitConnectedAt: z.number().int().positive().optional(),
    fitbitHealthUserId: z.string().regex(FITBIT_USER_ID_PATTERN).optional(),
    fitbitLegacyUserId: z.string().regex(FITBIT_USER_ID_PATTERN).optional(),
    corosAccessToken: z.string().regex(COROS_TOKEN_PATTERN).optional(),
    corosRefreshToken: z.string().regex(COROS_TOKEN_PATTERN).optional(),
    corosExpiresAt: z.number().int().positive().optional(),
    corosConnectedAt: z.number().int().positive().optional(),
    corosClientId: z.string().regex(COROS_CLIENT_ID_PATTERN).optional(),
    corosMcpUrl: z.string().regex(COROS_MCP_URL_PATTERN).optional(),
    corosTokenEndpoint: z.string().regex(COROS_ENDPOINT_PATTERN).optional(),
    corosResource: z.string().regex(COROS_ENDPOINT_PATTERN).optional(),
    corosRevocationEndpoint: z.string().regex(COROS_ENDPOINT_PATTERN).optional(),
    corosScope: z.string().regex(COROS_SCOPE_PATTERN).optional(),
    wahooAccessToken: z.string().regex(WAHOO_TOKEN_PATTERN).optional(),
    wahooRefreshToken: z.string().regex(WAHOO_TOKEN_PATTERN).optional(),
    wahooExpiresAt: z.number().int().positive().optional(),
    wahooConnectedAt: z.number().int().positive().optional(),
    wahooUserId: z.string().regex(WAHOO_USER_ID_PATTERN).optional(),
    wearables: wearablesSchema.optional(),
    demo: z.literal(true).optional(),
    demoDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    iat: z.number().int().nonnegative(),
    exp: z.number().int().positive(),
  })
  .superRefine((value, ctx) => {
    const hasKey = value.apiKey !== undefined;
    const hasAthlete = value.athleteId !== undefined;
    if (hasKey !== hasAthlete) {
      ctx.addIssue({
        code: "custom",
        path: [hasKey ? "athleteId" : "apiKey"],
        message: "Both intervals.icu credentials are required together.",
      });
    }
    if (value.garminMcpToken !== undefined && value.garminMcpUrl === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["garminMcpUrl"],
        message: "A Garmin MCP token needs a server URL.",
      });
    }
    if (
      (value.aiBaseUrl !== undefined || value.aiModel !== undefined) &&
      value.aiApiKey === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["aiApiKey"],
        message: "AI settings need an API key.",
      });
    }
    if (value.demo === true && value.account !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["account"],
        message: "A demo session cannot include a zone2 account.",
      });
    }
    if (value.demo === true && value.todoistApiKey !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["todoistApiKey"],
        message: "A demo session cannot include a Todoist connection.",
      });
    }
    const googleTasksCore = [
      value.googleTasksAccessToken,
      value.googleTasksRefreshToken,
      value.googleTasksExpiresAt,
      value.googleTasksConnectedAt,
    ];
    const hasGoogleTasksAny = googleTasksCore.some(
      (item) => item !== undefined,
    );
    if (hasGoogleTasksAny && !googleTasksCore.every((item) => item !== undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["googleTasksAccessToken"],
        message: "Google Tasks connection details are incomplete.",
      });
    }
    if (value.demo === true && hasGoogleTasksAny) {
      ctx.addIssue({
        code: "custom",
        path: ["googleTasksAccessToken"],
        message: "A demo session cannot include a Google Tasks connection.",
      });
    }
    const googleCalendarCore = [
      value.googleCalendarAccessToken,
      value.googleCalendarRefreshToken,
      value.googleCalendarExpiresAt,
      value.googleCalendarConnectedAt,
    ];
    const hasGoogleCalendarAny = googleCalendarCore.some(
      (item) => item !== undefined,
    );
    if (
      hasGoogleCalendarAny &&
      !googleCalendarCore.every((item) => item !== undefined)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["googleCalendarAccessToken"],
        message: "Google Calendar connection details are incomplete.",
      });
    }
    if (value.demo === true && hasGoogleCalendarAny) {
      ctx.addIssue({
        code: "custom",
        path: ["googleCalendarAccessToken"],
        message: "A demo session cannot include a Google Calendar connection.",
      });
    }
    const fitbitCore = [
      value.fitbitAccessToken,
      value.fitbitRefreshToken,
      value.fitbitExpiresAt,
      value.fitbitConnectedAt,
    ];
    const hasFitbitAny =
      fitbitCore.some((item) => item !== undefined) ||
      value.fitbitHealthUserId !== undefined ||
      value.fitbitLegacyUserId !== undefined;
    if (hasFitbitAny && !fitbitCore.every((item) => item !== undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["fitbitAccessToken"],
        message: "Fitbit connection details are incomplete.",
      });
    }
    if (value.demo === true && hasFitbitAny) {
      ctx.addIssue({
        code: "custom",
        path: ["fitbitAccessToken"],
        message: "A demo session cannot include a Fitbit connection.",
      });
    }
    const corosCore = [
      value.corosAccessToken,
      value.corosRefreshToken,
      value.corosExpiresAt,
      value.corosConnectedAt,
      value.corosClientId,
      value.corosMcpUrl,
      value.corosTokenEndpoint,
    ];
    const hasCorosAny =
      corosCore.some((item) => item !== undefined) ||
      value.corosResource !== undefined ||
      value.corosRevocationEndpoint !== undefined ||
      value.corosScope !== undefined;
    if (hasCorosAny && !corosCore.every((item) => item !== undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["corosAccessToken"],
        message: "COROS connection details are incomplete.",
      });
    }
    if (value.demo === true && hasCorosAny) {
      ctx.addIssue({
        code: "custom",
        path: ["corosAccessToken"],
        message: "A demo session cannot include a COROS connection.",
      });
    }
    const wahooCore = [
      value.wahooAccessToken,
      value.wahooRefreshToken,
      value.wahooExpiresAt,
      value.wahooConnectedAt,
      value.wahooUserId,
    ];
    const hasWahooAny = wahooCore.some((item) => item !== undefined);
    if (hasWahooAny && !wahooCore.every((item) => item !== undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["wahooAccessToken"],
        message: "Wahoo connection details are incomplete.",
      });
    }
    if (value.demo === true && hasWahooAny) {
      ctx.addIssue({
        code: "custom",
        path: ["wahooAccessToken"],
        message: "A demo session cannot include a Wahoo connection.",
      });
    }
    if (value.demo === true && hasWearables(value)) {
      ctx.addIssue({
        code: "custom",
        path: ["wearables"],
        message: "A demo session cannot include a wearable connection.",
      });
    }
    if (
      value.demo !== true &&
      value.account === undefined &&
      !value.garminApiKey &&
      !(hasKey && hasAthlete) &&
      value.stravaRefreshToken === undefined &&
      value.todoistApiKey === undefined &&
      value.googleTasksRefreshToken === undefined &&
      value.googleCalendarRefreshToken === undefined &&
      value.fitbitRefreshToken === undefined &&
      value.corosRefreshToken === undefined &&
      value.wahooRefreshToken === undefined &&
      !hasWearables(value)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["apiKey"],
        message: "A session needs at least one connected account.",
      });
    }
    const stravaCore = [
      value.stravaAccessToken,
      value.stravaRefreshToken,
      value.stravaExpiresAt,
      value.stravaAthleteId,
      value.stravaConnectedAt,
    ];
    const stravaExtras = [
      value.stravaAthleteName,
      value.stravaScope,
    ];
    const hasStravaCore = stravaCore.every((item) => item !== undefined);
    const hasStravaAny =
      stravaCore.some((item) => item !== undefined) ||
      stravaExtras.some((item) => item !== undefined);
    if (hasStravaAny && !hasStravaCore) {
      ctx.addIssue({
        code: "custom",
        path: ["stravaAccessToken"],
        message: "Strava connection details are incomplete.",
      });
    }
    if (value.demo === true && hasStravaAny) {
      ctx.addIssue({
        code: "custom",
        path: ["stravaAccessToken"],
        message: "A demo session cannot include a Strava connection.",
      });
    }
    if (value.demoDate !== undefined && value.demo !== true) {
      ctx.addIssue({
        code: "custom",
        path: ["demoDate"],
        message: "Only demo sessions can set a demo date.",
      });
    }
  });

export type SessionPayload = z.infer<typeof sessionPayloadSchema>;
export type SessionInput = {
  /** Signed-in zone2 email/password account. Immutable public ID. */
  account?: AccountInfo;
  /** True when connection keys should stay on this device only. */
  keyStore?: "local";
  /** True when the cookie was built from the account's saved keys. */
  keysSynced?: true;
  apiKey?: string;
  athleteId?: string;
  garminApiKey?: string;
  garminMcpUrl?: string;
  garminMcpToken?: string;
  stravaAccessToken?: string;
  stravaRefreshToken?: string;
  stravaExpiresAt?: number;
  stravaAthleteId?: string;
  stravaAthleteName?: string;
  stravaConnectedAt?: number;
  stravaScope?: string;
  aiApiKey?: string;
  aiBaseUrl?: string;
  aiModel?: string;
  todoistApiKey?: string;
  googleTasksAccessToken?: string;
  googleTasksRefreshToken?: string;
  googleTasksExpiresAt?: number;
  googleTasksConnectedAt?: number;
  googleCalendarAccessToken?: string;
  googleCalendarRefreshToken?: string;
  googleCalendarExpiresAt?: number;
  googleCalendarConnectedAt?: number;
  /** Chosen Google calendar ID (defaults to "primary"). */
  googleCalendarId?: string;
  /** Chosen Google task list ID (defaults to the first list). */
  googleTaskListId?: string;
  /** IANA time zone used when syncing planned training to Google Calendar. */
  googleTimeZone?: string;
  /** Fitbit through the Google Health API (Google OAuth tokens). */
  fitbitAccessToken?: string;
  fitbitRefreshToken?: string;
  fitbitExpiresAt?: number;
  fitbitConnectedAt?: number;
  fitbitHealthUserId?: string;
  fitbitLegacyUserId?: string;
  /** COROS MCP connection (self-service OAuth tokens and endpoints). */
  corosAccessToken?: string;
  corosRefreshToken?: string;
  corosExpiresAt?: number;
  corosConnectedAt?: number;
  corosClientId?: string;
  corosMcpUrl?: string;
  corosTokenEndpoint?: string;
  corosResource?: string;
  corosRevocationEndpoint?: string;
  corosScope?: string;
  /** Wahoo Cloud API OAuth tokens and the linked Wahoo user id. */
  wahooAccessToken?: string;
  wahooRefreshToken?: string;
  wahooExpiresAt?: number;
  wahooConnectedAt?: number;
  wahooUserId?: string;
  /** Polar, Suunto, Withings, Oura, WHOOP, and Concept2 connections. */
  wearables?: WearableConnections;
  /** Demo sessions need no credentials and are read-only. */
  demo?: true;
  /** Local date (YYYY-MM-DD) the demo viewer started on. */
  demoDate?: string;
};

export function sessionCredentials(session: SessionPayload): SessionInput {
  return {
    ...(session.account ? { account: session.account } : {}),
    ...(session.keyStore === "local" ? { keyStore: "local" as const } : {}),
    ...(session.keysSynced === true ? { keysSynced: true as const } : {}),
    ...(session.apiKey && session.athleteId
      ? { apiKey: session.apiKey, athleteId: session.athleteId }
      : {}),
    ...(session.garminApiKey ? { garminApiKey: session.garminApiKey } : {}),
    ...(session.garminMcpUrl ? { garminMcpUrl: session.garminMcpUrl } : {}),
    ...(session.garminMcpToken ? { garminMcpToken: session.garminMcpToken } : {}),
    ...(session.stravaAccessToken && session.stravaRefreshToken && session.stravaExpiresAt && session.stravaAthleteId && session.stravaConnectedAt
      ? {
          stravaAccessToken: session.stravaAccessToken,
          stravaRefreshToken: session.stravaRefreshToken,
          stravaExpiresAt: session.stravaExpiresAt,
          stravaAthleteId: session.stravaAthleteId,
          stravaConnectedAt: session.stravaConnectedAt,
        }
      : {}),
    ...(session.stravaAthleteName ? { stravaAthleteName: session.stravaAthleteName } : {}),
    ...(session.stravaScope !== undefined ? { stravaScope: session.stravaScope } : {}),
    ...(session.aiApiKey ? { aiApiKey: session.aiApiKey } : {}),
    ...(session.aiBaseUrl ? { aiBaseUrl: session.aiBaseUrl } : {}),
    ...(session.aiModel ? { aiModel: session.aiModel } : {}),
    ...(session.todoistApiKey
      ? { todoistApiKey: session.todoistApiKey }
      : {}),
    ...(session.googleTasksAccessToken &&
    session.googleTasksRefreshToken &&
    session.googleTasksExpiresAt &&
    session.googleTasksConnectedAt
      ? {
          googleTasksAccessToken: session.googleTasksAccessToken,
          googleTasksRefreshToken: session.googleTasksRefreshToken,
          googleTasksExpiresAt: session.googleTasksExpiresAt,
          googleTasksConnectedAt: session.googleTasksConnectedAt,
        }
      : {}),
    ...(session.googleCalendarAccessToken &&
    session.googleCalendarRefreshToken &&
    session.googleCalendarExpiresAt &&
    session.googleCalendarConnectedAt
      ? {
          googleCalendarAccessToken: session.googleCalendarAccessToken,
          googleCalendarRefreshToken: session.googleCalendarRefreshToken,
          googleCalendarExpiresAt: session.googleCalendarExpiresAt,
          googleCalendarConnectedAt: session.googleCalendarConnectedAt,
        }
      : {}),
    ...(session.googleCalendarId
      ? { googleCalendarId: session.googleCalendarId }
      : {}),
    ...(session.googleTaskListId
      ? { googleTaskListId: session.googleTaskListId }
      : {}),
    ...(session.googleTimeZone
      ? { googleTimeZone: session.googleTimeZone }
      : {}),
    ...(session.fitbitAccessToken &&
    session.fitbitRefreshToken &&
    session.fitbitExpiresAt &&
    session.fitbitConnectedAt
      ? {
          fitbitAccessToken: session.fitbitAccessToken,
          fitbitRefreshToken: session.fitbitRefreshToken,
          fitbitExpiresAt: session.fitbitExpiresAt,
          fitbitConnectedAt: session.fitbitConnectedAt,
        }
      : {}),
    ...(session.fitbitHealthUserId
      ? { fitbitHealthUserId: session.fitbitHealthUserId }
      : {}),
    ...(session.fitbitLegacyUserId
      ? { fitbitLegacyUserId: session.fitbitLegacyUserId }
      : {}),
    ...(session.corosAccessToken &&
    session.corosRefreshToken &&
    session.corosExpiresAt &&
    session.corosConnectedAt &&
    session.corosClientId &&
    session.corosMcpUrl &&
    session.corosTokenEndpoint
      ? {
          corosAccessToken: session.corosAccessToken,
          corosRefreshToken: session.corosRefreshToken,
          corosExpiresAt: session.corosExpiresAt,
          corosConnectedAt: session.corosConnectedAt,
          corosClientId: session.corosClientId,
          corosMcpUrl: session.corosMcpUrl,
          corosTokenEndpoint: session.corosTokenEndpoint,
          ...(session.corosResource
            ? { corosResource: session.corosResource }
            : {}),
          ...(session.corosRevocationEndpoint
            ? { corosRevocationEndpoint: session.corosRevocationEndpoint }
            : {}),
          ...(session.corosScope ? { corosScope: session.corosScope } : {}),
        }
      : {}),
    ...(session.wahooAccessToken &&
    session.wahooRefreshToken &&
    session.wahooExpiresAt &&
    session.wahooConnectedAt &&
    session.wahooUserId
      ? {
          wahooAccessToken: session.wahooAccessToken,
          wahooRefreshToken: session.wahooRefreshToken,
          wahooExpiresAt: session.wahooExpiresAt,
          wahooConnectedAt: session.wahooConnectedAt,
          wahooUserId: session.wahooUserId,
        }
      : {}),
    ...(session.wearables && hasWearables({ wearables: session.wearables })
      ? { wearables: session.wearables }
      : {}),
  };
}

export function sessionProviders(session: SessionPayload): ProviderStatus {
  return providersFromSession(session);
}

/**
 * Key material for session and short-lived OAuth state cookies. Uses
 * SESSION_SECRET when it is set to 32+ characters. When accounts are enabled
 * but SESSION_SECRET is missing, it derives a private fallback from the
 * server-only Supabase service key so account cookies cannot be forged with
 * the public built-in key. Otherwise it uses the built-in key.
 */
let warnedAboutBuiltInKey = false;

export function getKeyMaterial(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= MIN_OVERRIDE_SECRET_LENGTH) {
    return configured;
  }
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (supabaseKey && supabaseKey.length >= MIN_OVERRIDE_SECRET_LENGTH) {
    return `zone2.supabase-session-fallback:${supabaseKey}`;
  }
  if (process.env.NODE_ENV === "production" && !warnedAboutBuiltInKey) {
    warnedAboutBuiltInKey = true;
    console.warn(
      "SESSION_SECRET is not set to 32+ characters. Using the built-in session key. Add a SESSION_SECRET secret to this deployment.",
    );
  }
  return BUILT_IN_KEY_MATERIAL;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;

  const padded =
    value.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (value.length % 4)) % 4);

  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    "HKDF",
    false,
    ["deriveKey"],
  );

  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: HKDF_SALT,
      info: HKDF_INFO,
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function createSessionToken(
  input: SessionInput,
  nowMs: number = Date.now(),
): Promise<string> {
  const isDemo = input.demo === true;
  const hasIntervals =
    !isDemo && (input.apiKey !== undefined || input.athleteId !== undefined);
  let account: AccountInfo | undefined;
  if (input.account !== undefined) {
    if (isDemo) {
      throw new Error("Cannot create a demo session with account details.");
    }
    const parsedAccount = accountPayloadSchema.safeParse(input.account);
    if (!parsedAccount.success) {
      throw new Error("Cannot create a session from invalid account details.");
    }
    account = parsedAccount.data;
  }
  if (isDemo && (input.apiKey !== undefined || input.garminApiKey !== undefined)) {
    throw new Error("Cannot create a demo session with credentials.");
  }
  if (hasIntervals) {
    if (
      input.apiKey === undefined ||
      input.athleteId === undefined ||
      !INTERVALS_KEY_PATTERN.test(input.apiKey) ||
      !ATHLETE_ID_PATTERN.test(input.athleteId)
    ) {
      throw new Error("Cannot create a session from invalid credentials.");
    }
  }
  if (
    !isDemo &&
    input.garminApiKey !== undefined &&
    !GARMIN_KEY_PATTERN.test(input.garminApiKey)
  ) {
    throw new Error("Cannot create a session from invalid credentials.");
  }
  let demoDate: string | undefined;
  if (isDemo && input.demoDate !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.demoDate)) {
      throw new Error("Cannot create a demo session with an invalid date.");
    }
    demoDate = input.demoDate;
  }
  const hasMcp =
    input.garminMcpUrl !== undefined || input.garminMcpToken !== undefined;
  if (hasMcp) {
    if (
      input.garminMcpUrl === undefined ||
      !GARMIN_MCP_URL_PATTERN.test(input.garminMcpUrl) ||
      (input.garminMcpToken !== undefined &&
        !GARMIN_MCP_TOKEN_PATTERN.test(input.garminMcpToken))
    ) {
      throw new Error("Cannot create a session from invalid credentials.");
    }
  }
  const hasAi =
    input.aiApiKey !== undefined ||
    input.aiBaseUrl !== undefined ||
    input.aiModel !== undefined;
  if (hasAi) {
    if (
      input.aiApiKey === undefined ||
      !AI_API_KEY_PATTERN.test(input.aiApiKey) ||
      (input.aiBaseUrl !== undefined &&
        !AI_BASE_URL_PATTERN.test(input.aiBaseUrl)) ||
      (input.aiModel !== undefined && !AI_MODEL_PATTERN.test(input.aiModel))
    ) {
      throw new Error("Cannot create a session from invalid credentials.");
    }
  }
  if (input.todoistApiKey !== undefined) {
    if (isDemo) {
      throw new Error("Cannot create a demo session with credentials.");
    }
    if (!TODOIST_TOKEN_PATTERN.test(input.todoistApiKey)) {
      throw new Error("Cannot create a session from invalid credentials.");
    }
  }
  const hasGoogleTasks =
    input.googleTasksAccessToken !== undefined ||
    input.googleTasksRefreshToken !== undefined ||
    input.googleTasksExpiresAt !== undefined ||
    input.googleTasksConnectedAt !== undefined;
  if (hasGoogleTasks) {
    if (isDemo) {
      throw new Error("Cannot create a demo session with credentials.");
    }
    if (
      input.googleTasksAccessToken === undefined ||
      input.googleTasksRefreshToken === undefined ||
      input.googleTasksExpiresAt === undefined ||
      input.googleTasksConnectedAt === undefined ||
      !GOOGLE_TOKEN_PATTERN.test(input.googleTasksAccessToken) ||
      !GOOGLE_TOKEN_PATTERN.test(input.googleTasksRefreshToken) ||
      !Number.isSafeInteger(input.googleTasksExpiresAt) ||
      input.googleTasksExpiresAt <= 0 ||
      !Number.isSafeInteger(input.googleTasksConnectedAt) ||
      input.googleTasksConnectedAt <= 0
    ) {
      throw new Error("Cannot create a session from invalid credentials.");
    }
  }
  const hasGoogleCalendar =
    input.googleCalendarAccessToken !== undefined ||
    input.googleCalendarRefreshToken !== undefined ||
    input.googleCalendarExpiresAt !== undefined ||
    input.googleCalendarConnectedAt !== undefined;
  if (hasGoogleCalendar) {
    if (isDemo) {
      throw new Error("Cannot create a demo session with credentials.");
    }
    if (
      input.googleCalendarAccessToken === undefined ||
      input.googleCalendarRefreshToken === undefined ||
      input.googleCalendarExpiresAt === undefined ||
      input.googleCalendarConnectedAt === undefined ||
      !GOOGLE_TOKEN_PATTERN.test(input.googleCalendarAccessToken) ||
      !GOOGLE_TOKEN_PATTERN.test(input.googleCalendarRefreshToken) ||
      !Number.isSafeInteger(input.googleCalendarExpiresAt) ||
      input.googleCalendarExpiresAt <= 0 ||
      !Number.isSafeInteger(input.googleCalendarConnectedAt) ||
      input.googleCalendarConnectedAt <= 0
    ) {
      throw new Error("Cannot create a session from invalid credentials.");
    }
  }
  const hasFitbit =
    input.fitbitAccessToken !== undefined ||
    input.fitbitRefreshToken !== undefined ||
    input.fitbitExpiresAt !== undefined ||
    input.fitbitConnectedAt !== undefined ||
    input.fitbitHealthUserId !== undefined ||
    input.fitbitLegacyUserId !== undefined;
  if (hasFitbit) {
    if (isDemo) {
      throw new Error("Cannot create a demo session with credentials.");
    }
    if (
      input.fitbitAccessToken === undefined ||
      input.fitbitRefreshToken === undefined ||
      input.fitbitExpiresAt === undefined ||
      input.fitbitConnectedAt === undefined ||
      !GOOGLE_TOKEN_PATTERN.test(input.fitbitAccessToken) ||
      !GOOGLE_TOKEN_PATTERN.test(input.fitbitRefreshToken) ||
      !Number.isSafeInteger(input.fitbitExpiresAt) ||
      input.fitbitExpiresAt <= 0 ||
      !Number.isSafeInteger(input.fitbitConnectedAt) ||
      input.fitbitConnectedAt <= 0 ||
      (input.fitbitHealthUserId !== undefined &&
        !FITBIT_USER_ID_PATTERN.test(input.fitbitHealthUserId)) ||
      (input.fitbitLegacyUserId !== undefined &&
        !FITBIT_USER_ID_PATTERN.test(input.fitbitLegacyUserId))
    ) {
      throw new Error("Cannot create a session from invalid credentials.");
    }
  }
  const hasCoros =
    input.corosAccessToken !== undefined ||
    input.corosRefreshToken !== undefined ||
    input.corosExpiresAt !== undefined ||
    input.corosConnectedAt !== undefined ||
    input.corosClientId !== undefined ||
    input.corosMcpUrl !== undefined ||
    input.corosTokenEndpoint !== undefined ||
    input.corosResource !== undefined ||
    input.corosRevocationEndpoint !== undefined ||
    input.corosScope !== undefined;
  if (hasCoros) {
    if (isDemo) {
      throw new Error("Cannot create a demo session with credentials.");
    }
    if (
      input.corosAccessToken === undefined ||
      input.corosRefreshToken === undefined ||
      input.corosExpiresAt === undefined ||
      input.corosConnectedAt === undefined ||
      input.corosClientId === undefined ||
      input.corosMcpUrl === undefined ||
      input.corosTokenEndpoint === undefined ||
      !COROS_TOKEN_PATTERN.test(input.corosAccessToken) ||
      !COROS_TOKEN_PATTERN.test(input.corosRefreshToken) ||
      !Number.isSafeInteger(input.corosExpiresAt) ||
      input.corosExpiresAt <= 0 ||
      !Number.isSafeInteger(input.corosConnectedAt) ||
      input.corosConnectedAt <= 0 ||
      !COROS_CLIENT_ID_PATTERN.test(input.corosClientId) ||
      !COROS_MCP_URL_PATTERN.test(input.corosMcpUrl) ||
      !COROS_ENDPOINT_PATTERN.test(input.corosTokenEndpoint) ||
      (input.corosResource !== undefined &&
        !COROS_ENDPOINT_PATTERN.test(input.corosResource)) ||
      (input.corosRevocationEndpoint !== undefined &&
        !COROS_ENDPOINT_PATTERN.test(input.corosRevocationEndpoint)) ||
      (input.corosScope !== undefined &&
        !COROS_SCOPE_PATTERN.test(input.corosScope))
    ) {
      throw new Error("Cannot create a session from invalid credentials.");
    }
  }
  const hasWahoo =
    input.wahooAccessToken !== undefined ||
    input.wahooRefreshToken !== undefined ||
    input.wahooExpiresAt !== undefined ||
    input.wahooConnectedAt !== undefined ||
    input.wahooUserId !== undefined;
  if (hasWahoo) {
    if (isDemo) {
      throw new Error("Cannot create a session with credentials.");
    }
    if (
      input.wahooAccessToken === undefined ||
      input.wahooRefreshToken === undefined ||
      input.wahooExpiresAt === undefined ||
      input.wahooConnectedAt === undefined ||
      input.wahooUserId === undefined ||
      !WAHOO_TOKEN_PATTERN.test(input.wahooAccessToken) ||
      !WAHOO_TOKEN_PATTERN.test(input.wahooRefreshToken) ||
      !Number.isSafeInteger(input.wahooExpiresAt) ||
      input.wahooExpiresAt <= 0 ||
      !Number.isSafeInteger(input.wahooConnectedAt) ||
      input.wahooConnectedAt <= 0 ||
      !WAHOO_USER_ID_PATTERN.test(input.wahooUserId)
    ) {
      throw new Error("Cannot create a session from invalid credentials.");
    }
  }
  const hasWearablesInput =
    input.wearables !== undefined && hasWearables({ wearables: input.wearables });
  if (hasWearablesInput) {
    if (isDemo) {
      throw new Error("Cannot create a session with credentials.");
    }
    const checked = wearablesSchema.safeParse(input.wearables);
    if (!checked.success) {
      throw new Error("Cannot create a session from invalid credentials.");
    }
  }
  if (
    (input.googleCalendarId !== undefined &&
      !GOOGLE_CALENDAR_ID_PATTERN.test(input.googleCalendarId)) ||
    (input.googleTaskListId !== undefined &&
      !GOOGLE_TASK_LIST_ID_PATTERN.test(input.googleTaskListId)) ||
    (input.googleTimeZone !== undefined &&
      !GOOGLE_TIME_ZONE_PATTERN.test(input.googleTimeZone))
  ) {
    throw new Error("Cannot create a session from invalid credentials.");
  }
  const hasStrava =
    input.stravaAccessToken !== undefined ||
    input.stravaRefreshToken !== undefined ||
    input.stravaExpiresAt !== undefined ||
    input.stravaAthleteId !== undefined ||
    input.stravaAthleteName !== undefined ||
    input.stravaConnectedAt !== undefined ||
    input.stravaScope !== undefined;
  if (hasStrava) {
    if (isDemo) {
      throw new Error("Cannot create a demo session with credentials.");
    }
    if (
      input.stravaAccessToken === undefined ||
      input.stravaRefreshToken === undefined ||
      input.stravaExpiresAt === undefined ||
      input.stravaAthleteId === undefined ||
      input.stravaConnectedAt === undefined ||
      !STRAVA_TOKEN_PATTERN.test(input.stravaAccessToken) ||
      !STRAVA_TOKEN_PATTERN.test(input.stravaRefreshToken) ||
      !Number.isSafeInteger(input.stravaExpiresAt) ||
      input.stravaExpiresAt <= 0 ||
      !STRAVA_ATHLETE_ID_PATTERN.test(input.stravaAthleteId) ||
      !Number.isSafeInteger(input.stravaConnectedAt) ||
      input.stravaConnectedAt <= 0 ||
      (input.stravaAthleteName !== undefined &&
        !STRAVA_ATHLETE_NAME_PATTERN.test(input.stravaAthleteName)) ||
      (input.stravaScope !== undefined &&
        !STRAVA_SCOPE_PATTERN.test(input.stravaScope))
    ) {
      throw new Error("Cannot create a session from invalid credentials.");
    }
  }
  if (
    !isDemo &&
    !account &&
    !hasIntervals &&
    input.garminApiKey === undefined &&
    !hasStrava &&
    input.todoistApiKey === undefined &&
    !hasGoogleTasks &&
    !hasGoogleCalendar &&
    !hasFitbit &&
    !hasCoros &&
    !hasWahoo &&
    !hasWearablesInput
  ) {
    throw new Error("Cannot create a session without a connected account.");
  }

  const issuedAt = Math.floor(nowMs / 1_000);
  const payload: SessionPayload = {
    v: 1,
    sid: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    ...(account ? { account } : {}),
    ...(!isDemo && account && input.keyStore === "local"
      ? { keyStore: "local" as const }
      : {}),
    ...(!isDemo && account && input.keyStore !== "local" && input.keysSynced === true
      ? { keysSynced: true as const }
      : {}),
    ...(isDemo ? { demo: true as const } : {}),
    ...(demoDate !== undefined ? { demoDate } : {}),
    ...(hasIntervals
      ? { apiKey: input.apiKey, athleteId: input.athleteId }
      : {}),
    ...(input.garminApiKey !== undefined
      ? { garminApiKey: input.garminApiKey }
      : {}),
    ...(input.garminMcpUrl !== undefined
      ? { garminMcpUrl: input.garminMcpUrl }
      : {}),
    ...(input.garminMcpToken !== undefined
      ? { garminMcpToken: input.garminMcpToken }
      : {}),
    ...(hasStrava
      ? {
          stravaAccessToken: input.stravaAccessToken,
          stravaRefreshToken: input.stravaRefreshToken,
          stravaExpiresAt: input.stravaExpiresAt,
          stravaAthleteId: input.stravaAthleteId,
          stravaConnectedAt: input.stravaConnectedAt,
          ...(input.stravaAthleteName !== undefined
            ? { stravaAthleteName: input.stravaAthleteName }
            : {}),
          ...(input.stravaScope !== undefined
            ? { stravaScope: input.stravaScope }
            : {}),
        }
      : {}),
    ...(input.aiApiKey !== undefined ? { aiApiKey: input.aiApiKey } : {}),
    ...(input.aiBaseUrl !== undefined ? { aiBaseUrl: input.aiBaseUrl } : {}),
    ...(!isDemo && input.aiModel !== undefined ? { aiModel: input.aiModel } : {}),
    ...(input.todoistApiKey !== undefined
      ? { todoistApiKey: input.todoistApiKey }
      : {}),
    ...(hasGoogleTasks
      ? {
          googleTasksAccessToken: input.googleTasksAccessToken,
          googleTasksRefreshToken: input.googleTasksRefreshToken,
          googleTasksExpiresAt: input.googleTasksExpiresAt,
          googleTasksConnectedAt: input.googleTasksConnectedAt,
        }
      : {}),
    ...(hasGoogleCalendar
      ? {
          googleCalendarAccessToken: input.googleCalendarAccessToken,
          googleCalendarRefreshToken: input.googleCalendarRefreshToken,
          googleCalendarExpiresAt: input.googleCalendarExpiresAt,
          googleCalendarConnectedAt: input.googleCalendarConnectedAt,
        }
      : {}),
    ...(input.googleCalendarId !== undefined
      ? { googleCalendarId: input.googleCalendarId }
      : {}),
    ...(input.googleTaskListId !== undefined
      ? { googleTaskListId: input.googleTaskListId }
      : {}),
    ...(input.googleTimeZone !== undefined
      ? { googleTimeZone: input.googleTimeZone }
      : {}),
    ...(hasFitbit
      ? {
          fitbitAccessToken: input.fitbitAccessToken,
          fitbitRefreshToken: input.fitbitRefreshToken,
          fitbitExpiresAt: input.fitbitExpiresAt,
          fitbitConnectedAt: input.fitbitConnectedAt,
          ...(input.fitbitHealthUserId !== undefined
            ? { fitbitHealthUserId: input.fitbitHealthUserId }
            : {}),
          ...(input.fitbitLegacyUserId !== undefined
            ? { fitbitLegacyUserId: input.fitbitLegacyUserId }
            : {}),
        }
      : {}),
    ...(hasCoros
      ? {
          corosAccessToken: input.corosAccessToken,
          corosRefreshToken: input.corosRefreshToken,
          corosExpiresAt: input.corosExpiresAt,
          corosConnectedAt: input.corosConnectedAt,
          corosClientId: input.corosClientId,
          corosMcpUrl: input.corosMcpUrl,
          corosTokenEndpoint: input.corosTokenEndpoint,
          ...(input.corosResource !== undefined
            ? { corosResource: input.corosResource }
            : {}),
          ...(input.corosRevocationEndpoint !== undefined
            ? { corosRevocationEndpoint: input.corosRevocationEndpoint }
            : {}),
          ...(input.corosScope !== undefined
            ? { corosScope: input.corosScope }
            : {}),
        }
      : {}),
    ...(hasWahoo
      ? {
          wahooAccessToken: input.wahooAccessToken,
          wahooRefreshToken: input.wahooRefreshToken,
          wahooExpiresAt: input.wahooExpiresAt,
          wahooConnectedAt: input.wahooConnectedAt,
          wahooUserId: input.wahooUserId,
        }
      : {}),
    ...(hasWearablesInput ? { wearables: input.wearables } : {}),
    iat: issuedAt,
    exp: issuedAt + SESSION_TTL_SECONDS,
  };

  const key = await deriveAesKey(getKeyMaterial());
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: TOKEN_AAD },
    key,
    encoder.encode(JSON.stringify(payload)),
  );

  return `${TOKEN_VERSION}.${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(ciphertext))}`;
}

export async function readSessionToken(
  token: string | null | undefined,
  nowMs: number = Date.now(),
): Promise<SessionPayload | null> {
  if (!token) return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [version, ivPart, cipherPart] = parts;
  if (version !== TOKEN_VERSION || !ivPart || !cipherPart) return null;

  const iv = base64UrlToBytes(ivPart);
  const ciphertext = base64UrlToBytes(cipherPart);
  if (!iv || iv.length !== 12 || !ciphertext || ciphertext.length < 17) {
    return null;
  }

  try {
    const key = await deriveAesKey(getKeyMaterial());
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: TOKEN_AAD },
      key,
      ciphertext,
    );

    const parsed: unknown = JSON.parse(decoder.decode(plaintext));
    const payload = sessionPayloadSchema.safeParse(parsed);
    if (!payload.success) return null;

    const nowSeconds = Math.floor(nowMs / 1_000);
    if (payload.data.exp <= nowSeconds) return null;
    if (
      payload.data.exp <= payload.data.iat ||
      payload.data.exp - payload.data.iat > SESSION_TTL_SECONDS
    ) {
      return null;
    }

    return payload.data;
  } catch {
    return null;
  }
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  };
}

export function clearSessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  };
}
