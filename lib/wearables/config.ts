import { normalizeOutboundUrl } from "@/lib/security/outbound-url";
import type { WearableProviderId } from "./catalog";

/**
 * Server-only OAuth configuration for the wearable and health connections.
 * Client IDs and secrets are read from server environment variables only:
 * POLAR_CLIENT_ID / POLAR_CLIENT_SECRET, SUUNTO_CLIENT_ID / SUUNTO_CLIENT_SECRET,
 * WITHINGS_CLIENT_ID / WITHINGS_CLIENT_SECRET, OURA_CLIENT_ID / OURA_CLIENT_SECRET,
 * WHOOP_CLIENT_ID / WHOOP_CLIENT_SECRET (also needs WHOOP_ENABLED=1
 * because WHOOP apps need approval before live use), and
 * CONCEPT2_CLIENT_ID / CONCEPT2_CLIENT_SECRET.
 */

type EnvPrefix =
  | "POLAR"
  | "SUUNTO"
  | "WITHINGS"
  | "OURA"
  | "WHOOP"
  | "CONCEPT2";

type ProviderDefinition = {
  id: WearableProviderId;
  name: string;
  envPrefix: EnvPrefix;
  authorizeUrl: string;
  tokenUrl: string;
  apiBase: string;
  /** Read-only scopes requested from the provider. */
  scopes: readonly string[];
  /** Where client credentials go on token requests. */
  tokenAuth: "basic" | "body";
  /** Token lifetime used when the provider omits expires_in. */
  defaultExpiresInSeconds: number;
  /** True for Withings, whose API wraps replies in { status, body }. */
  withingsEnvelope?: boolean;
  /** Extra form field sent on token requests (Withings action=requesttoken). */
  tokenAction?: string;
  /** Providers whose apps need approval before live use. */
  requiresApprovalFlag?: boolean;
};

export const WEARABLE_DEFINITIONS: Record<
  WearableProviderId,
  ProviderDefinition
> = {
  polar: {
    id: "polar",
    name: "Polar",
    envPrefix: "POLAR",
    authorizeUrl: "https://flow.polar.com/oauth2/authorization",
    tokenUrl: "https://polarremote.com/v2/oauth2/token",
    apiBase: "https://www.polaraccesslink.com/v3",
    scopes: ["accesslink.read_all"],
    tokenAuth: "basic",
    defaultExpiresInSeconds: 3_600,
  },
  suunto: {
    id: "suunto",
    name: "Suunto",
    envPrefix: "SUUNTO",
    authorizeUrl: "https://cloudapi-oauth.suunto.com/oauth/authorize",
    tokenUrl: "https://cloudapi-oauth.suunto.com/oauth/token",
    apiBase: "https://cloudapi.suunto.com",
    scopes: ["workout", "daily"],
    tokenAuth: "basic",
    defaultExpiresInSeconds: 3_600,
  },
  withings: {
    id: "withings",
    name: "Withings",
    envPrefix: "WITHINGS",
    authorizeUrl: "https://account.withings.com/oauth2_user/authorize2",
    tokenUrl: "https://wbsapi.withings.net/v2/oauth2",
    apiBase: "https://wbsapi.withings.net",
    scopes: ["user.metrics", "user.activity", "user.sleepevents"],
    tokenAuth: "body",
    defaultExpiresInSeconds: 10_800,
    withingsEnvelope: true,
    tokenAction: "requesttoken",
  },
  oura: {
    id: "oura",
    name: "Oura",
    envPrefix: "OURA",
    authorizeUrl: "https://cloud.ouraring.com/oauth/authorize",
    tokenUrl: "https://api.ouraring.com/oauth/token",
    apiBase: "https://api.ouraring.com/v2/usercollection",
    scopes: ["personal", "daily", "heartrate", "workout"],
    tokenAuth: "body",
    defaultExpiresInSeconds: 86_400,
  },
  whoop: {
    id: "whoop",
    name: "WHOOP",
    envPrefix: "WHOOP",
    authorizeUrl: "https://api.prod.whoop.com/oauth/oauth2/auth",
    tokenUrl: "https://api.prod.whoop.com/oauth/oauth2/token",
    apiBase: "https://api.prod.whoop.com/developer/v2",
    scopes: [
      "read:recovery",
      "read:cycles",
      "read:sleep",
      "read:workout",
      "read:profile",
      "offline",
    ],
    tokenAuth: "body",
    defaultExpiresInSeconds: 3_600,
    requiresApprovalFlag: true,
  },
  concept2: {
    id: "concept2",
    name: "Concept2",
    envPrefix: "CONCEPT2",
    authorizeUrl: "https://log.concept2.com/oauth/authorize",
    tokenUrl: "https://log.concept2.com/oauth/access_token",
    apiBase: "https://log.concept2.com/api",
    scopes: ["user:read", "results:read"],
    tokenAuth: "body",
    defaultExpiresInSeconds: 3_600,
  },
};

export const WEARABLE_OAUTH_CALLBACK_PREFIX = "/api/wearables";

export function wearableCallbackPath(provider: WearableProviderId): string {
  return `${WEARABLE_OAUTH_CALLBACK_PREFIX}/${provider}/oauth/callback`;
}

export function wearableDefaultRedirectUri(
  provider: WearableProviderId,
): string {
  return `https://zone2.fyi${wearableCallbackPath(provider)}`;
}

export type WearableConfig = {
  provider: WearableProviderId;
  clientId: string;
  clientSecret: string;
  /** Optional explicit callback URL. When unset it is derived from the request. */
  redirectUri: string | null;
};

const CLIENT_ID_PATTERN = /^[\x21-\x7E]{4,200}$/;
const CLIENT_SECRET_PATTERN = /^[\x21-\x7E]{4,400}$/;

function envFlag(name: string): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

/**
 * Server-only OAuth client config for one provider, or null when it is not
 * configured (or WHOOP is not switched on yet).
 */
export function getWearableConfig(
  provider: WearableProviderId,
): WearableConfig | null {
  const definition = WEARABLE_DEFINITIONS[provider];
  if (definition.requiresApprovalFlag && !envFlag("WHOOP_ENABLED")) {
    return null;
  }
  const clientId =
    process.env[`${definition.envPrefix}_CLIENT_ID`]?.trim() ?? "";
  const clientSecret =
    process.env[`${definition.envPrefix}_CLIENT_SECRET`]?.trim() ?? "";
  if (
    !CLIENT_ID_PATTERN.test(clientId) ||
    !CLIENT_SECRET_PATTERN.test(clientSecret)
  ) {
    return null;
  }
  const redirectUri =
    process.env[`${definition.envPrefix}_REDIRECT_URI`]?.trim() || null;
  return { provider, clientId, clientSecret, redirectUri };
}

export function isWearableConfigured(provider: WearableProviderId): boolean {
  return getWearableConfig(provider) !== null;
}

function allowLocalRedirect(provider: WearableProviderId): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  return envFlag(`${WEARABLE_DEFINITIONS[provider].envPrefix}_ALLOW_LOCAL`);
}

function firstHeaderValue(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim();
  return first || null;
}

/**
 * The OAuth callback URL sent to the provider. It must match the callback
 * registered in the provider's developer console. The path always stays
 * /api/wearables/<provider>/oauth/callback.
 */
export function resolveWearableRedirectUri(
  provider: WearableProviderId,
  request: Request,
  config: WearableConfig,
): string | null {
  const callbackPath = wearableCallbackPath(provider);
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
    // Registered callbacks use the apex host for zone2.fyi.
    if (origin === "https://www.zone2.fyi") origin = "https://zone2.fyi";
    candidate = `${origin.replace(/\/+$/, "")}${callbackPath}`;
  }

  const checked = normalizeOutboundUrl(candidate, {
    allowLocal: allowLocalRedirect(provider),
    maxLength: 300,
    allowSearch: false,
  });
  if (!checked.ok) return null;
  if (checked.url.pathname !== callbackPath) return null;
  const { hostname, protocol } = checked.url;
  const isLocalHost =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]";
  if (
    protocol !== "https:" &&
    !(isLocalHost && allowLocalRedirect(provider))
  ) {
    return null;
  }
  return checked.url.href;
}

export function buildWearableAuthorizeUrl(
  provider: WearableProviderId,
  input: { clientId: string; redirectUri: string; state: string },
): string {
  const definition = WEARABLE_DEFINITIONS[provider];
  const url = new URL(definition.authorizeUrl);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", definition.scopes.join(" "));
  url.searchParams.set("state", input.state);
  return url.toString();
}

/**
 * True when the granted scope string includes every scope the provider needs.
 * Providers that omit scope in the token reply pass an empty value and the
 * caller accepts the token.
 */
export function hasWearableScope(
  provider: WearableProviderId,
  scope: string | null | undefined,
): boolean {
  if (!scope) return true;
  const granted = new Set(
    scope
      .split(/[\s,]+/)
      .map((item) => item.trim())
      .filter(Boolean),
  );
  return WEARABLE_DEFINITIONS[provider].scopes.every((item) =>
    granted.has(item),
  );
}
