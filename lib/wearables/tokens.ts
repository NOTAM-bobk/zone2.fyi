import { z } from "zod";
import type { WearableProviderId } from "./catalog";
import {
  WEARABLE_DEFINITIONS,
  getWearableConfig,
} from "./config";
import { WearableTokenError } from "./errors";

export type WearableTokenSet = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scope: string | null;
  /** Provider user id returned by the token endpoint (Withings), if any. */
  userId: string | null;
};

type FetchLike = typeof fetch;

export type WearableTokenRequestOptions = {
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
};

const expiresInSchema = z
  .union([z.number(), z.string()])
  .optional()
  .nullable()
  .transform((value) => {
    if (value === undefined || value === null) return null;
    const parsed = typeof value === "number" ? value : Number(value);
    return Number.isFinite(parsed) && parsed > 0 && parsed <= 31_536_000
      ? Math.floor(parsed)
      : null;
  });

const tokenFieldsSchema = z
  .object({
    access_token: z.string().min(1).max(8_192),
    refresh_token: z.string().min(1).max(8_192).optional().nullable(),
    expires_in: expiresInSchema,
    scope: z.string().max(2_000).optional().nullable(),
    userid: z.union([z.number(), z.string()]).optional().nullable(),
    user_id: z.union([z.number(), z.string()]).optional().nullable(),
  })
  .passthrough();

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function errorCodeOf(payload: unknown): string | null {
  const record = asRecord(payload);
  if (!record) return null;
  const code = record.error;
  if (typeof code === "string") return code;
  if (record.status !== undefined && record.status !== 0) {
    return typeof record.error === "string" ? record.error : "withings";
  }
  return null;
}

/** Withings nests token data under `body`; other providers return it flat. */
function unwrapTokenPayload(provider: WearableProviderId, payload: unknown): unknown {
  const definition = WEARABLE_DEFINITIONS[provider];
  if (!definition.withingsEnvelope) return payload;
  const record = asRecord(payload);
  if (!record) return payload;
  if (record.status !== undefined && record.status !== 0) return payload;
  return record.body ?? payload;
}

async function requestTokens(
  provider: WearableProviderId,
  params: Record<string, string>,
  options: WearableTokenRequestOptions,
): Promise<WearableTokenSet> {
  const definition = WEARABLE_DEFINITIONS[provider];
  const config = getWearableConfig(provider);
  if (!config) throw new WearableTokenError("config");

  const body = new URLSearchParams(params);
  if (definition.tokenAction) body.set("action", definition.tokenAction);
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  };
  if (definition.tokenAuth === "basic") {
    headers.Authorization = `Basic ${btoa(
      `${config.clientId}:${config.clientSecret}`,
    )}`;
  } else {
    body.set("client_id", config.clientId);
    body.set("client_secret", config.clientSecret);
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? 10_000);
  const onAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", onAbort, { once: true });
  }

  let response: Response;
  try {
    response = await fetchImpl(definition.tokenUrl, {
      method: "POST",
      headers,
      body,
      cache: "no-store",
      // Never follow redirects with the client secret attached.
      redirect: "manual",
      signal: controller.signal,
    });
  } catch {
    if (options.signal?.aborted && !timedOut) {
      throw new WearableTokenError("network");
    }
    throw new WearableTokenError(timedOut ? "timeout" : "network");
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }

  let payload: unknown = null;
  try {
    payload = (await response.json()) as unknown;
  } catch {
    payload = null;
  }

  if (response.status === 429) {
    throw new WearableTokenError("rate_limited", 429);
  }
  if (
    response.status === 400 ||
    response.status === 401 ||
    response.status === 403
  ) {
    const code = errorCodeOf(payload);
    throw new WearableTokenError(
      code === "invalid_client" ? "config" : "unauthorized",
      response.status,
    );
  }
  if (!response.ok) {
    throw new WearableTokenError("upstream", response.status);
  }

  const unwrapped = unwrapTokenPayload(provider, payload);
  const parsed = tokenFieldsSchema.safeParse(unwrapped);
  if (!parsed.success) {
    throw new WearableTokenError("invalid_response", response.status);
  }
  const expiresIn =
    parsed.data.expires_in ?? definition.defaultExpiresInSeconds;
  const userIdRaw = parsed.data.userid ?? parsed.data.user_id ?? null;
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token ?? null,
    expiresAt: Math.floor(Date.now() / 1_000) + expiresIn,
    scope: parsed.data.scope ?? null,
    userId:
      userIdRaw === null || String(userIdRaw).trim() === ""
        ? null
        : String(userIdRaw).trim().slice(0, 128),
  };
}

export function exchangeWearableCode(
  provider: WearableProviderId,
  code: string,
  redirectUri: string,
  options: WearableTokenRequestOptions = {},
): Promise<WearableTokenSet> {
  return requestTokens(
    provider,
    {
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
    },
    options,
  );
}

export function refreshWearableToken(
  provider: WearableProviderId,
  refreshToken: string,
  options: WearableTokenRequestOptions = {},
): Promise<WearableTokenSet> {
  return requestTokens(
    provider,
    { grant_type: "refresh_token", refresh_token: refreshToken },
    options,
  );
}
