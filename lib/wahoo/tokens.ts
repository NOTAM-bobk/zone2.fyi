import { z } from "zod";
import {
  WAHOO_API_BASE,
  WAHOO_TOKEN_URL,
  getWahooConfig,
} from "./config";
import { WahooTokenError } from "./errors";

export type WahooTokenSet = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scope: string | null;
};

/** Access tokens last two hours; use that when Wahoo omits expires_in. */
const DEFAULT_EXPIRES_IN_SECONDS = 7_200;

const expiresInSchema = z
  .union([z.number(), z.string()])
  .optional()
  .nullable()
  .transform((value) => {
    if (value === undefined || value === null) return null;
    const parsed = typeof value === "number" ? value : Number(value);
    return Number.isFinite(parsed) && parsed > 0 && parsed <= 86_400
      ? Math.floor(parsed)
      : null;
  });

const tokenResponseSchema = z.object({
  access_token: z.string().min(1).max(8_192),
  refresh_token: z.string().min(1).max(8_192).optional().nullable(),
  expires_in: expiresInSchema,
  scope: z.string().max(2_000).optional().nullable(),
  token_type: z.string().max(40).optional().nullable(),
});

type FetchLike = typeof fetch;

export type WahooTokenRequestOptions = {
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
};

async function requestTokens(
  params: Record<string, string>,
  options: WahooTokenRequestOptions = {},
): Promise<WahooTokenSet> {
  const config = getWahooConfig();
  if (!config) throw new WahooTokenError("config");

  const body = new URLSearchParams({
    ...params,
    client_id: config.clientId,
    client_secret: config.clientSecret,
  });
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);
  const onAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", onAbort, { once: true });
  }
  let response: Response;
  try {
    response = await fetchImpl(WAHOO_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body,
      cache: "no-store",
      // Never follow redirects with the client secret attached.
      redirect: "manual",
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new WahooTokenError("timeout");
    }
    throw new WahooTokenError("network");
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }

  if (response.status === 400 || response.status === 401 || response.status === 403) {
    throw new WahooTokenError("unauthorized", response.status);
  }
  if (response.status === 429) {
    throw new WahooTokenError("rate_limited", 429);
  }
  if (!response.ok) {
    throw new WahooTokenError("upstream", response.status);
  }

  let payload: unknown;
  try {
    payload = (await response.json()) as unknown;
  } catch {
    throw new WahooTokenError("invalid_response", response.status);
  }
  const parsed = tokenResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new WahooTokenError("invalid_response", response.status);
  }
  const expiresIn = parsed.data.expires_in ?? DEFAULT_EXPIRES_IN_SECONDS;
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token ?? null,
    expiresAt: Math.floor(Date.now() / 1_000) + expiresIn,
    scope: parsed.data.scope ?? null,
  };
}

export function exchangeWahooCode(
  code: string,
  redirectUri: string,
  options: WahooTokenRequestOptions = {},
): Promise<WahooTokenSet> {
  return requestTokens(
    {
      code,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    },
    options,
  );
}

export function refreshWahooToken(
  refreshToken: string,
  options: WahooTokenRequestOptions = {},
): Promise<WahooTokenSet> {
  return requestTokens(
    { refresh_token: refreshToken, grant_type: "refresh_token" },
    options,
  );
}

/**
 * Best-effort permission revoke when the Wahoo connection is removed. Resolves
 * true when Wahoo accepted the call; never throws.
 */
export async function revokeWahooPermissions(
  accessToken: string,
  options: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<boolean> {
  if (!accessToken) return false;
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${WAHOO_API_BASE}/v1/permissions`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? 3_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
