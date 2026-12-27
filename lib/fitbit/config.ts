import { normalizeOutboundUrl } from "@/lib/security/outbound-url";

export type FitbitConfig = {
  clientId: string;
  clientSecret: string;
  /** Optional explicit callback URL. When unset it is derived from the request. */
  redirectUri: string | null;
};

export const FITBIT_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const FITBIT_OAUTH_CALLBACK_PATH = "/api/fitbit/oauth/callback";
export const FITBIT_HEALTH_API_BASE = "https://health.googleapis.com";
/** Where Google asks people to link Google Health or migrate Fitbit. */
export const FITBIT_HEALTH_SIGNUP_URL = "https://fitbit.google.com/auth/signup";
/** Where people move an existing Fitbit account to a Google Account. */
export const FITBIT_MIGRATION_HELP_URL =
  "https://support.google.com/fitbit/answer/14237024";

const CLIENT_ID_PATTERN = /^[A-Za-z0-9_-]{6,120}\.apps\.googleusercontent\.com$/;
const CLIENT_SECRET_PATTERN = /^[\x21-\x7E]{8,256}$/;

/**
 * Read-only Google Health scopes for the Fitbit connection: workouts and
 * activity, sleep, and health measurements (heart rate, HRV, weight, SpO2).
 */
export const FITBIT_SCOPES = [
  "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly",
  "https://www.googleapis.com/auth/googlehealth.sleep.readonly",
  "https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly",
] as const;

/**
 * Server-only Fitbit (Google Health API) OAuth client. Set FITBIT_CLIENT_ID
 * and FITBIT_CLIENT_SECRET in the hosting environment. FITBIT_REDIRECT_URI is
 * optional when the app runs on the host Google redirects back to.
 */
export function getFitbitConfig(): FitbitConfig | null {
  const clientId = process.env.FITBIT_CLIENT_ID?.trim() ?? "";
  const clientSecret = process.env.FITBIT_CLIENT_SECRET?.trim() ?? "";
  if (
    !CLIENT_ID_PATTERN.test(clientId) ||
    !CLIENT_SECRET_PATTERN.test(clientSecret)
  ) {
    return null;
  }
  const redirectUri = process.env.FITBIT_REDIRECT_URI?.trim() || null;
  return { clientId, clientSecret, redirectUri };
}

export function isFitbitConfigured(): boolean {
  return getFitbitConfig() !== null;
}

function allowLocalRedirect(): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  const raw = process.env.FITBIT_ALLOW_LOCAL?.trim().toLowerCase();
  return raw === "1" || raw === "true";
}

function firstHeaderValue(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim();
  return first || null;
}

/**
 * The OAuth callback URL sent to Google. It must match a redirect URI
 * registered on the "zone2.fyi Fitbit" Web application client.
 */
export function resolveFitbitRedirectUri(
  request: Request,
  config: FitbitConfig,
): string | null {
  let candidate: string;
  if (config.redirectUri) {
    candidate = config.redirectUri;
  } else {
    const url = new URL(request.url);
    const forwardedHost =
      firstHeaderValue(request.headers.get("x-forwarded-host")) ??
      firstHeaderValue(request.headers.get("host"));
    const forwardedProto = firstHeaderValue(
      request.headers.get("x-forwarded-proto"),
    );
    let origin = url.origin;
    if (forwardedHost) {
      const proto = (
        forwardedProto ?? url.protocol.replace(":", "")
      ).toLowerCase();
      if (proto === "https" || proto === "http") {
        origin = `${proto}://${forwardedHost}`;
      }
    }
    candidate = `${origin.replace(/\/+$/, "")}${FITBIT_OAUTH_CALLBACK_PATH}`;
  }

  const checked = normalizeOutboundUrl(candidate, {
    allowLocal: allowLocalRedirect(),
    maxLength: 300,
    allowSearch: false,
  });
  if (!checked.ok) return null;
  // Keep the path exact so the registered callback matches.
  if (checked.url.pathname !== FITBIT_OAUTH_CALLBACK_PATH) return null;
  const { hostname, protocol } = checked.url;
  const isLocalHost =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]";
  if (protocol !== "https:" && !(isLocalHost && allowLocalRedirect())) {
    return null;
  }
  return checked.url.href;
}

export function buildFitbitAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(FITBIT_AUTHORIZE_URL);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", FITBIT_SCOPES.join(" "));
  // Offline access plus consent returns a refresh token so the connection
  // keeps working after the one-hour access token expires.
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", input.state);
  return url.toString();
}

/** True when the granted scope string includes every scope Fitbit needs. */
export function hasFitbitScope(scope: string | null | undefined): boolean {
  if (!scope) return false;
  const granted = new Set(scope.split(/\s+/).filter(Boolean));
  return FITBIT_SCOPES.every((item) => granted.has(item));
}
