import { z } from "zod";
import { getFitbitConfig } from "./config";
import { FitbitTokenError } from "./errors";

export const FITBIT_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const FITBIT_REVOKE_URL = "https://oauth2.googleapis.com/revoke";

export type FitbitTokenSet = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scope: string | null;
};

const DEFAULT_EXPIRES_IN_SECONDS = 3_600;

const tokenResponseSchema = z.object({
  access_token: z.string().min(1).max(4_096),
  refresh_token: z.string().min(1).max(4_096).optional().nullable(),
  expires_in: z.number().int().positive().max(86_400).optional().nullable(),
  scope: z.string().max(2_000).optional().nullable(),
  token_type: z.string().max(40).optional().nullable(),
});

type FetchLike = typeof fetch;

export type FitbitTokenRequestOptions = {
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
};

async function requestTokens(
  params: Record<string, string>,
  options: FitbitTokenRequestOptions = {},
): Promise<FitbitTokenSet> {
  const config = getFitbitConfig();
  if (!config) throw new FitbitTokenError("config");

  const body = new URLSearchParams({
    ...params,
    client_id: config.clientId,
    client_secret: config.clientSecret,
  });
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? 10_000,
  );
  const onAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", onAbort, { once: true });
  }
  let response: Response;
  try {
    response = await fetchImpl(FITBIT_TOKEN_URL, {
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
  } catch {
    throw new FitbitTokenError("network");
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }

  if (response.status === 400 || response.status === 401) {
    throw new FitbitTokenError("unauthorized", response.status);
  }
  if (response.status === 429) {
    throw new FitbitTokenError("rate_limited", 429);
  }
  if (!response.ok) {
    throw new FitbitTokenError("upstream", response.status);
  }

  let payload: unknown;
  try {
    payload = (await response.json()) as unknown;
  } catch {
    throw new FitbitTokenError("invalid_response", response.status);
  }
  const parsed = tokenResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new FitbitTokenError("invalid_response", response.status);
  }
  const expiresIn = parsed.data.expires_in ?? DEFAULT_EXPIRES_IN_SECONDS;
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token ?? null,
    expiresAt: Math.floor(Date.now() / 1_000) + expiresIn,
    scope: parsed.data.scope ?? null,
  };
}

export function exchangeFitbitCode(
  code: string,
  redirectUri: string,
  options: FitbitTokenRequestOptions = {},
): Promise<FitbitTokenSet> {
  return requestTokens(
    {
      code,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    },
    options,
  );
}

export function refreshFitbitToken(
  refreshToken: string,
  options: FitbitTokenRequestOptions = {},
): Promise<FitbitTokenSet> {
  return requestTokens(
    { refresh_token: refreshToken, grant_type: "refresh_token" },
    options,
  );
}

/**
 * Best-effort grant revocation when the Fitbit connection is removed. Resolves
 * true when Google accepted the revoke call; never throws.
 */
export async function revokeFitbitToken(
  token: string,
  options: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<boolean> {
  if (!token) return false;
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(FITBIT_REVOKE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({ token }),
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? 3_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
