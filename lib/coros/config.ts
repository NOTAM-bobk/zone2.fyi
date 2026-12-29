import { normalizeOutboundUrl } from "@/lib/security/outbound-url";

/**
 * COROS MCP connection constants. COROS offers self-service OAuth on its MCP
 * server: no client ID or secret is stored in the environment, because the app
 * registers itself dynamically on the first connect.
 */

export const COROS_MCP_URL = "https://mcp.coros.com/mcp";

export const COROS_REGION_MCP_URLS = {
  us: "https://mcpus.coros.com/mcp",
  eu: "https://mcpeu.coros.com/mcp",
  cn: "https://mcpcn.coros.com/mcp",
} as const;

export type CorosRegion = keyof typeof COROS_REGION_MCP_URLS;
export const COROS_REGIONS: readonly CorosRegion[] = ["us", "eu", "cn"];

export const COROS_OAUTH_CALLBACK_PATH = "/api/coros/oauth/callback";
export const COROS_CLIENT_NAME = "zone2.fyi";
export const COROS_SCOPE = "openid mcp.tools offline_access";
export const COROS_SCOPES = ["openid", "mcp.tools", "offline_access"] as const;

export function parseCorosRegion(
  value: string | null | undefined,
): CorosRegion | null {
  if (!value) return null;
  const key = value.trim().toLowerCase();
  return key === "us" || key === "eu" || key === "cn" ? key : null;
}

/** MCP endpoint for the chosen region, or the default gateway discovery. */
export function corosMcpUrlForRegion(region: string | null | undefined): string {
  const key = parseCorosRegion(region);
  return key ? COROS_REGION_MCP_URLS[key] : COROS_MCP_URL;
}

/** Only the known COROS MCP endpoints may be saved on a connection. */
export function normalizeCorosMcpUrl(raw: string): string | null {
  const value = raw.trim();
  if (value === COROS_MCP_URL) return value;
  for (const url of Object.values(COROS_REGION_MCP_URLS)) {
    if (value === url) return value;
  }
  return null;
}

/** True when the granted scope string includes every scope COROS needs. */
export function hasCorosScope(scope: string | null | undefined): boolean {
  if (!scope) return false;
  const granted = new Set(scope.split(/\s+/).filter(Boolean));
  return COROS_SCOPES.every((item) => granted.has(item));
}

function allowLocalRedirect(): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  const raw = process.env.COROS_ALLOW_LOCAL?.trim().toLowerCase();
  return raw === "1" || raw === "true";
}

function firstHeaderValue(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim();
  return first || null;
}

/**
 * The OAuth callback URL sent to COROS. It is derived from the request host so
 * preview deployments and localhost keep their own callback, and it must keep
 * the exact callback path.
 */
export function resolveCorosRedirectUri(request: Request): string | null {
  const configured = process.env.COROS_REDIRECT_URI?.trim();
  let candidate: string;
  if (configured) {
    candidate = configured;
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
    // The registered callback uses the apex host for zone2.fyi.
    if (origin === "https://www.zone2.fyi") origin = "https://zone2.fyi";
    candidate = `${origin.replace(/\/+$/, "")}${COROS_OAUTH_CALLBACK_PATH}`;
  }

  const checked = normalizeOutboundUrl(candidate, {
    allowLocal: allowLocalRedirect(),
    maxLength: 300,
    allowSearch: false,
  });
  if (!checked.ok) return null;
  if (checked.url.pathname !== COROS_OAUTH_CALLBACK_PATH) return null;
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
