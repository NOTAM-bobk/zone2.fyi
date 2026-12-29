import { normalizeOutboundUrl } from "@/lib/security/outbound-url";

/**
 * Wahoo Cloud API connection constants. Client credentials are read only from
 * server-side environment variables: WAHOO_CLIENT_ID and WAHOO_CLIENT_SECRET.
 */

export const WAHOO_API_BASE = "https://api.wahooligan.com";
export const WAHOO_AUTHORIZE_URL = `${WAHOO_API_BASE}/oauth/authorize`;
export const WAHOO_TOKEN_URL = `${WAHOO_API_BASE}/oauth/token`;
export const WAHOO_OAUTH_CALLBACK_PATH = "/api/wahoo/oauth/callback";
/** Registered callback URL on the Wahoo API application. */
export const WAHOO_DEFAULT_REDIRECT_URI = `https://zone2.fyi${WAHOO_OAUTH_CALLBACK_PATH}`;

/** Scopes requested from Wahoo, in the order the API application lists them. */
export const WAHOO_SCOPES = [
  "email",
  "user_read",
  "power_zones_read",
  "workouts_read",
  "workouts_write",
  "plans_read",
  "plans_write",
  "routes_read",
  "offline_data",
] as const;
export const WAHOO_SCOPE = WAHOO_SCOPES.join(" ");

export type WahooConfig = {
  clientId: string;
  clientSecret: string;
  /** Optional explicit callback URL. When unset the zone2.fyi callback is used. */
  redirectUri: string | null;
};

const CLIENT_ID_PATTERN = /^[\x21-\x7E]{4,200}$/;
const CLIENT_SECRET_PATTERN = /^[\x21-\x7E]{4,400}$/;

/** Server-only Wahoo OAuth client, or null when it is not configured. */
export function getWahooConfig(): WahooConfig | null {
  const clientId = process.env.WAHOO_CLIENT_ID?.trim() ?? "";
  const clientSecret = process.env.WAHOO_CLIENT_SECRET?.trim() ?? "";
  if (
    !CLIENT_ID_PATTERN.test(clientId) ||
    !CLIENT_SECRET_PATTERN.test(clientSecret)
  ) {
    return null;
  }
  const redirectUri = process.env.WAHOO_REDIRECT_URI?.trim() || null;
  return { clientId, clientSecret, redirectUri };
}

export function isWahooConfigured(): boolean {
  return getWahooConfig() !== null;
}

function allowLocalRedirect(): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  const raw = process.env.WAHOO_ALLOW_LOCAL?.trim().toLowerCase();
  return raw === "1" || raw === "true";
}

/**
 * The OAuth callback URL sent to Wahoo. Production uses the registered
 * https://zone2.fyi/api/wahoo/oauth/callback address. WAHOO_REDIRECT_URI can
 * override it for preview deployments or local testing, but the path must stay
 * /api/wahoo/oauth/callback.
 */
export function resolveWahooRedirectUri(config: WahooConfig): string | null {
  const candidate = config.redirectUri ?? WAHOO_DEFAULT_REDIRECT_URI;
  const checked = normalizeOutboundUrl(candidate, {
    allowLocal: allowLocalRedirect(),
    maxLength: 300,
    allowSearch: false,
  });
  if (!checked.ok) return null;
  if (checked.url.pathname !== WAHOO_OAUTH_CALLBACK_PATH) return null;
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

export function buildWahooAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(WAHOO_AUTHORIZE_URL);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", WAHOO_SCOPE);
  url.searchParams.set("state", input.state);
  return url.toString();
}

/** True when the granted scope string includes every scope Wahoo needs. */
export function hasWahooScope(scope: string | null | undefined): boolean {
  if (!scope) return false;
  const granted = new Set(scope.split(/[\s,]+/).filter(Boolean));
  return WAHOO_SCOPES.every((item) => granted.has(item));
}
