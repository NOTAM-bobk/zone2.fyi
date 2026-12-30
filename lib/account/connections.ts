import { z } from "zod";
import {
  deleteAccountConnections,
  getAccountConnections,
  isAccountStoreConfigured,
  saveAccountConnections,
} from "@/lib/account/supabase";
import {
  getKeyMaterial,
  sessionCredentials,
  type SessionInput,
  type SessionPayload,
  type WearableConnections,
  type WearableConnectionRecord,
} from "@/lib/session";

/**
 * Backend storage for connection keys.
 *
 * Only provider keys and tokens live here: intervals.icu, Garmin, Fitbit
 * (Google Health), COROS, Wahoo, Strava, Garmin MCP, Todoist, Google
 * Tasks/Calendar, and AI settings. Activities, wellness, streams, and other
 * fitness data are never uploaded or stored here (Wahoo webhook workout
 * summaries live in the separate mytempo_wahoo_activities table). Keys are encrypted with AES-GCM
 * using the deployment session secret before they reach Supabase, so the
 * database holds ciphertext only.
 *
 * The browser's encrypted session cookie keeps a copy as a cache. Account
 * storage is the default; people can switch to this-device-only storage in
 * Settings, which removes the backend copy.
 */

const ENVELOPE_VERSION = "ck1";
const ENVELOPE_AAD = new TextEncoder().encode("zone2.connections.v1");
const HKDF_SALT = new TextEncoder().encode("zone2.connections.salt.v1");
const HKDF_INFO = new TextEncoder().encode("zone2.connections.key.v1");
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const INTERVALS_KEY_PATTERN = /^[\x21-\x7E]{8,256}$/;
const GARMIN_KEY_PATTERN = /^[\x21-\x7E]{8,512}$/;
const GARMIN_MCP_URL_PATTERN = /^https?:\/\/[\x21-\x7E]{1,290}$/;
const GARMIN_MCP_TOKEN_PATTERN = /^[\x21-\x7E]{8,2048}$/;
const AI_API_KEY_PATTERN = /^[\x21-\x7E]{8,300}$/;
const AI_BASE_URL_PATTERN = /^https?:\/\/[\x21-\x7E]{1,190}$/;
const AI_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,79}$/;
const ATHLETE_ID_PATTERN = /^i\d{1,12}$/;
const STRAVA_TOKEN_PATTERN = /^[\x21-\x7E]{8,512}$/;
const STRAVA_ATHLETE_ID_PATTERN = /^\d{1,20}$/;
const STRAVA_ATHLETE_NAME_PATTERN = /^[\x20-\x7E]{1,120}$/;
const STRAVA_SCOPE_PATTERN = /^[A-Za-z0-9_:, ]{0,200}$/;
const TODOIST_TOKEN_PATTERN = /^[\x21-\x7E]{8,512}$/;
const GOOGLE_TOKEN_PATTERN = /^[\x21-\x7E]{8,4096}$/;
const GOOGLE_CALENDAR_ID_PATTERN = /^[\x21-\x7E]{1,256}$/;
const GOOGLE_TASK_LIST_ID_PATTERN = /^[\x21-\x7E]{1,1024}$/;
const GOOGLE_TIME_ZONE_PATTERN = /^[A-Za-z0-9_+\-/]{1,64}$/;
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

const wearableConnectionKeysSchema = z
  .object({
    accessToken: z.string().regex(WEARABLE_TOKEN_PATTERN),
    refreshToken: z.string().regex(WEARABLE_TOKEN_PATTERN),
    expiresAt: z.number().int().positive(),
    connectedAt: z.number().int().positive(),
    userId: z.string().regex(WEARABLE_USER_ID_PATTERN).optional(),
  })
  .strict();

const wearableConnectionsKeysSchema = z
  .object({
    polar: wearableConnectionKeysSchema.optional(),
    suunto: wearableConnectionKeysSchema.optional(),
    withings: wearableConnectionKeysSchema.optional(),
    oura: wearableConnectionKeysSchema.optional(),
    whoop: wearableConnectionKeysSchema.optional(),
    concept2: wearableConnectionKeysSchema.optional(),
  })
  .strict();

export type ConnectionKeys = {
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
  googleCalendarId?: string;
  googleTaskListId?: string;
  googleTimeZone?: string;
  fitbitAccessToken?: string;
  fitbitRefreshToken?: string;
  fitbitExpiresAt?: number;
  fitbitConnectedAt?: number;
  fitbitHealthUserId?: string;
  fitbitLegacyUserId?: string;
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
  wahooAccessToken?: string;
  wahooRefreshToken?: string;
  wahooExpiresAt?: number;
  wahooConnectedAt?: number;
  wahooUserId?: string;
  wearables?: WearableConnections;
};

const connectionKeysSchema = z
  .object({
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
    wearables: wearableConnectionsKeysSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if ((value.apiKey !== undefined) !== (value.athleteId !== undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["apiKey"],
        message: "Both intervals.icu key fields are required together.",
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
    const stravaCore = [
      value.stravaAccessToken,
      value.stravaRefreshToken,
      value.stravaExpiresAt,
      value.stravaAthleteId,
      value.stravaConnectedAt,
    ];
    const hasStravaAny =
      stravaCore.some((item) => item !== undefined) ||
      value.stravaAthleteName !== undefined ||
      value.stravaScope !== undefined;
    if (hasStravaAny && !stravaCore.every((item) => item !== undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["stravaAccessToken"],
        message: "Strava connection details are incomplete.",
      });
    }
    const googleTasksCore = [
      value.googleTasksAccessToken,
      value.googleTasksRefreshToken,
      value.googleTasksExpiresAt,
      value.googleTasksConnectedAt,
    ];
    if (
      googleTasksCore.some((item) => item !== undefined) &&
      !googleTasksCore.every((item) => item !== undefined)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["googleTasksAccessToken"],
        message: "Google Tasks connection details are incomplete.",
      });
    }
    const googleCalendarCore = [
      value.googleCalendarAccessToken,
      value.googleCalendarRefreshToken,
      value.googleCalendarExpiresAt,
      value.googleCalendarConnectedAt,
    ];
    if (
      googleCalendarCore.some((item) => item !== undefined) &&
      !googleCalendarCore.every((item) => item !== undefined)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["googleCalendarAccessToken"],
        message: "Google Calendar connection details are incomplete.",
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
    const wahooCore = [
      value.wahooAccessToken,
      value.wahooRefreshToken,
      value.wahooExpiresAt,
      value.wahooConnectedAt,
      value.wahooUserId,
    ];
    if (
      wahooCore.some((item) => item !== undefined) &&
      !wahooCore.every((item) => item !== undefined)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["wahooAccessToken"],
        message: "Wahoo connection details are incomplete.",
      });
    }
  });

const KEY_FIELDS = [
  "apiKey",
  "athleteId",
  "garminApiKey",
  "garminMcpUrl",
  "garminMcpToken",
  "stravaAccessToken",
  "stravaRefreshToken",
  "stravaExpiresAt",
  "stravaAthleteId",
  "stravaAthleteName",
  "stravaConnectedAt",
  "stravaScope",
  "aiApiKey",
  "aiBaseUrl",
  "aiModel",
  "todoistApiKey",
  "googleTasksAccessToken",
  "googleTasksRefreshToken",
  "googleTasksExpiresAt",
  "googleTasksConnectedAt",
  "googleCalendarAccessToken",
  "googleCalendarRefreshToken",
  "googleCalendarExpiresAt",
  "googleCalendarConnectedAt",
  "googleCalendarId",
  "googleTaskListId",
  "googleTimeZone",
  "fitbitAccessToken",
  "fitbitRefreshToken",
  "fitbitExpiresAt",
  "fitbitConnectedAt",
  "fitbitHealthUserId",
  "fitbitLegacyUserId",
  "corosAccessToken",
  "corosRefreshToken",
  "corosExpiresAt",
  "corosConnectedAt",
  "corosClientId",
  "corosMcpUrl",
  "corosTokenEndpoint",
  "corosResource",
  "corosRevocationEndpoint",
  "corosScope",
  "wahooAccessToken",
  "wahooRefreshToken",
  "wahooExpiresAt",
  "wahooConnectedAt",
  "wahooUserId",
  "wearables",
] as const satisfies readonly (keyof ConnectionKeys)[];

/** Copy only provider keys and tokens out of a session-shaped object. */
export function keysFromSession(
  session: Partial<SessionInput> | SessionPayload | null | undefined,
): ConnectionKeys {
  const keys: ConnectionKeys = {};
  if (!session) return keys;
  const source = session as Record<string, unknown>;
  for (const field of KEY_FIELDS) {
    const value = source[field];
    if (value !== undefined) {
      (keys as Record<string, unknown>)[field] = value;
    }
  }
  return keys;
}

/** Copy credentials without any provider keys, marked synced with an empty account. */
export function withoutConnectionKeys(input: SessionInput): SessionInput {
  const next: SessionInput = { ...input };
  for (const field of KEY_FIELDS) {
    delete (next as Record<string, unknown>)[field];
  }
  delete next.keyStore;
  next.keysSynced = true;
  return next;
}

export function hasConnectionKeys(keys: ConnectionKeys): boolean {
  const providers = keys as {
    garminApiKey?: string;
    garminMcpUrl?: string;
    aiApiKey?: string;
    stravaRefreshToken?: string;
    todoistApiKey?: string;
    googleTasksRefreshToken?: string;
    googleCalendarRefreshToken?: string;
    fitbitRefreshToken?: string;
    corosRefreshToken?: string;
    wahooRefreshToken?: string;
    wearables?: Partial<Record<string, { refreshToken?: string }>>;
  };
  const wearableConnected = Object.values(keys.wearables ?? {}).some(
    (entry) => Boolean(entry?.refreshToken),
  );
  return Boolean(
    (keys.apiKey && keys.athleteId) ||
      providers.garminApiKey ||
      providers.garminMcpUrl ||
      providers.aiApiKey ||
      providers.stravaRefreshToken ||
      providers.todoistApiKey ||
      providers.googleTasksRefreshToken ||
      providers.googleCalendarRefreshToken ||
      providers.fitbitRefreshToken ||
      providers.corosRefreshToken ||
      providers.wahooRefreshToken ||
      wearableConnected,
  );
}

/** Merge saved keys with local cookie keys. Local (newer) keys win. */
export function mergeConnectionKeys(
  saved: ConnectionKeys | null | undefined,
  local: ConnectionKeys | null | undefined,
): ConnectionKeys {
  const merged: ConnectionKeys = { ...(saved ?? {}) };
  for (const field of KEY_FIELDS) {
    if (field === "wearables") continue;
    const value = local?.[field];
    if (value !== undefined) {
      (merged as Record<string, unknown>)[field] = value;
    }
  }
  // Wearable connections merge one provider at a time so adding a provider on
  // one device does not drop the others.
  if (saved?.wearables || local?.wearables) {
    const wearables: WearableConnections = { ...(saved?.wearables ?? {}) };
    for (const [provider, entry] of Object.entries(local?.wearables ?? {})) {
      if (entry !== undefined) {
        (wearables as Record<string, WearableConnectionRecord>)[provider] = entry;
      }
    }
    if (Object.keys(wearables).length > 0) merged.wearables = wearables;
  }
  return merged;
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

async function deriveConnectionsKey(secret: string): Promise<CryptoKey> {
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

export async function sealConnectionKeys(
  keys: ConnectionKeys,
): Promise<string> {
  const key = await deriveConnectionsKey(getKeyMaterial());
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: ENVELOPE_AAD },
    key,
    encoder.encode(JSON.stringify(keys)),
  );
  return `${ENVELOPE_VERSION}.${bytesToBase64Url(iv)}.${bytesToBase64Url(
    new Uint8Array(ciphertext),
  )}`;
}

export async function openConnectionKeys(
  envelope: string,
): Promise<ConnectionKeys | null> {
  const parts = envelope.split(".");
  if (parts.length !== 3 || parts[0] !== ENVELOPE_VERSION) return null;
  const iv = base64UrlToBytes(parts[1] ?? "");
  const ciphertext = base64UrlToBytes(parts[2] ?? "");
  if (!iv || iv.length !== 12 || !ciphertext || ciphertext.length < 17) {
    return null;
  }
  try {
    const key = await deriveConnectionsKey(getKeyMaterial());
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: ENVELOPE_AAD },
      key,
      ciphertext,
    );
    const parsed: unknown = JSON.parse(decoder.decode(plaintext));
    const result = connectionKeysSchema.safeParse(parsed);
    return result.success ? (result.data as ConnectionKeys) : null;
  } catch {
    return null;
  }
}

/** Encrypted keys saved on the account, or null when none are stored. */
export async function loadStoredConnectionKeys(
  accountId: string,
): Promise<ConnectionKeys | null> {
  if (!isAccountStoreConfigured()) return null;
  const envelope = await getAccountConnections(accountId);
  if (!envelope) return null;
  const keys = await openConnectionKeys(envelope);
  if (!keys) return null;
  return hasConnectionKeys(keys) ? keys : null;
}

/** Replace the saved keys for an account. Empty key sets delete the row. */
export async function saveStoredConnectionKeys(
  accountId: string,
  keys: ConnectionKeys,
): Promise<void> {
  const safeKeys = keysFromSession(keys);
  if (!hasConnectionKeys(safeKeys)) {
    await deleteStoredConnectionKeys(accountId);
    return;
  }
  await saveAccountConnections(accountId, await sealConnectionKeys(safeKeys));
}

export async function deleteStoredConnectionKeys(
  accountId: string,
): Promise<void> {
  await deleteAccountConnections(accountId);
}

export type KeyStorageMode = "account" | "local";

/**
 * Persist the next credential set for a signed-in account and update the
 * session markers that tell the cookie cache whether keys live on the
 * account or only on this device. Mutates `next`.
 */
export async function persistConnectionKeys(
  session: SessionPayload,
  next: SessionInput,
  options: { saveToAccount?: boolean } = {},
): Promise<KeyStorageMode> {
  const account = session.account;
  if (!account || session.demo) return "local";

  // A local-only choice sticks until the person switches back to account
  // storage in Settings, unless a route explicitly asks to save to account.
  const wantAccount =
    options.saveToAccount !== undefined
      ? options.saveToAccount
      : session.keyStore !== "local";

  // Remove the keys from `next` before storing so bookkeeping fields are not
  // part of the payload.
  const keys = keysFromSession(next);

  if (!wantAccount) {
    try {
      if (isAccountStoreConfigured()) {
        await deleteStoredConnectionKeys(account.id);
      }
    } catch {
      // The local choice still works when storage is unavailable.
    }
    next.keyStore = "local";
    delete next.keysSynced;
    return "local";
  }

  delete next.keyStore;
  if (!isAccountStoreConfigured()) {
    delete next.keysSynced;
    return "account";
  }

  try {
    await saveStoredConnectionKeys(account.id, keys);
    next.keysSynced = true;
    return "account";
  } catch {
    // Keep the keys in the encrypted cookie so the connection still works.
    // Leaving keysSynced unset lets the next load try the backend again.
    delete next.keysSynced;
    return "account";
  }
}

/** Reissue the cookie credentials with keys loaded from the account merged in. */
export function credentialsWithKeys(
  session: SessionPayload,
  keys: ConnectionKeys,
): SessionInput {
  return { ...sessionCredentials(session), ...keys };
}
