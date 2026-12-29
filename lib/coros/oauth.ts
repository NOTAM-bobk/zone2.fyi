import { normalizeOutboundUrl } from "@/lib/security/outbound-url";
import {
  COROS_CLIENT_NAME,
  COROS_MCP_URL,
  COROS_SCOPE,
  COROS_SCOPES,
} from "./config";
import { CorosOAuthError, type CorosOAuthErrorKind } from "./errors";

/**
 * OAuth client for COROS MCP: protected resource metadata (RFC 9728) →
 * authorization server metadata (RFC 8414) → dynamic client registration
 * (RFC 7591) as a public client with PKCE S256 → token exchange, refresh, and
 * revocation. Every endpoint comes from the network and passes the outbound
 * URL guard before it is used.
 */

export type CorosOAuthFetchOptions = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export type CorosOAuthServer = {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  revocationEndpoint: string | null;
  registrationEndpoint: string | null;
  resource: string;
  scopes: string[];
};

export type CorosOAuthClient = {
  clientId: string;
  tokenAuthMethod: "none";
};

export type CorosTokenSet = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scope: string | null;
  tokenType: string;
};

const MAX_BODY_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 12_000;

function allowLocalOAuth(): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  const raw = process.env.COROS_ALLOW_LOCAL?.trim().toLowerCase();
  return raw === "1" || raw === "true";
}

/** Validate an OAuth endpoint URL before fetching or redirecting to it. */
export function normalizeCorosOAuthUrl(
  raw: string,
  options: { allowLocal?: boolean; allowSearch?: boolean } = {},
): string {
  const result = normalizeOutboundUrl(raw, {
    allowLocal: options.allowLocal ?? allowLocalOAuth(),
    maxLength: 400,
    allowSearch: options.allowSearch ?? false,
  });
  if (!result.ok) {
    throw new CorosOAuthError("discovery", "OAuth URL is not allowed.");
  }
  return result.url.href;
}

function requireHttpsOrLocal(
  raw: string,
  kind: CorosOAuthErrorKind,
  allowLocal: boolean,
  allowSearch = false,
): URL {
  const result = normalizeOutboundUrl(raw, {
    allowLocal,
    maxLength: 400,
    allowSearch,
  });
  if (!result.ok) {
    throw new CorosOAuthError(kind, "OAuth URL is not allowed.");
  }
  const url = result.url;
  const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "https:" && !(isLocal && allowLocal)) {
    throw new CorosOAuthError(kind, "OAuth URL must use HTTPS.");
  }
  return url;
}

async function fetchJsonLimited(
  url: string,
  init: RequestInit,
  options: CorosOAuthFetchOptions,
  errorKind: CorosOAuthErrorKind,
): Promise<{ status: number; body: unknown }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  try {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        ...init,
        cache: "no-store",
        redirect: "manual",
        signal: controller.signal,
      });
    } catch {
      throw new CorosOAuthError(errorKind, "Could not reach COROS.");
    }
    const text = await response.text().catch(() => "");
    if (text.length > MAX_BODY_BYTES) {
      await response.body?.cancel().catch(() => {});
      throw new CorosOAuthError(errorKind, "COROS reply is too large.");
    }
    let body: unknown = null;
    if (text.trim()) {
      try {
        body = JSON.parse(text) as unknown;
      } catch {
        body = null;
      }
    }
    if (
      response.type === "opaqueredirect" ||
      (response.status >= 300 && response.status < 400)
    ) {
      return { status: 0, body: null };
    }
    return { status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function stringListField(record: Record<string, unknown>, key: string): string[] {
  const value = record[key];
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Random PKCE verifier plus its S256 challenge. */
export async function createCorosPkcePair(): Promise<{
  verifier: string;
  challenge: string;
}> {
  const verifier = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(48)));
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return { verifier, challenge: bytesToBase64Url(new Uint8Array(digest)) };
}

/** Random OAuth state value (base64url, URL safe). */
export function createCorosOAuthState(): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(24)));
}

async function fetchAuthorizationServerMetadata(
  issuer: string,
  options: CorosOAuthFetchOptions,
  allowLocal: boolean,
): Promise<Record<string, unknown>> {
  const issuerUrl = requireHttpsOrLocal(issuer, "discovery", allowLocal);
  const path = issuerUrl.pathname.replace(/\/+$/, "");
  const candidates = [
    `${issuerUrl.origin}/.well-known/oauth-authorization-server${path}`,
    `${issuerUrl.origin}/.well-known/openid-configuration${path}`,
    `${issuerUrl.origin}${path}/.well-known/openid-configuration`,
  ];
  for (const candidate of candidates) {
    const { status, body } = await fetchJsonLimited(
      candidate,
      { method: "GET", headers: { Accept: "application/json" } },
      options,
      "discovery",
    );
    if (status === 200 && asRecord(body)) return asRecord(body) as Record<string, unknown>;
  }
  throw new CorosOAuthError("discovery", "COROS OAuth metadata was not found.");
}

/**
 * Discover the COROS OAuth server and its endpoints from an MCP URL.
 */
export async function discoverCorosOAuth(
  mcpUrl: string,
  options: CorosOAuthFetchOptions = {},
): Promise<CorosOAuthServer> {
  const allowLocal = allowLocalOAuth();
  const normalizedMcp = requireHttpsOrLocal(
    mcpUrl === COROS_MCP_URL ? COROS_MCP_URL : normalizeCorosOAuthUrl(mcpUrl, { allowLocal }),
    "discovery",
    allowLocal,
  );
  const resourcePath = normalizedMcp.pathname.replace(/\/+$/, "");
  const candidates = [
    `${normalizedMcp.origin}/.well-known/oauth-protected-resource${resourcePath}`,
    `${normalizedMcp.origin}/.well-known/oauth-protected-resource`,
  ];
  let metadata: Record<string, unknown> | null = null;
  for (const candidate of candidates) {
    const { status, body } = await fetchJsonLimited(
      candidate,
      { method: "GET", headers: { Accept: "application/json" } },
      options,
      "discovery",
    );
    if (status === 200 && asRecord(body)) {
      metadata = asRecord(body);
      break;
    }
  }
  if (!metadata) {
    throw new CorosOAuthError(
      "discovery",
      "COROS resource metadata was not found.",
    );
  }
  const servers = stringListField(metadata, "authorization_servers");
  const issuerRaw = servers[0];
  if (!issuerRaw) {
    throw new CorosOAuthError("discovery", "COROS OAuth issuer is missing.");
  }
  const issuerUrl = requireHttpsOrLocal(issuerRaw, "discovery", allowLocal);
  const issuedResource =
    stringField(metadata, "resource") ?? normalizedMcp.href;
  const resourceUrl = requireHttpsOrLocal(issuedResource, "discovery", allowLocal);

  const server = await fetchAuthorizationServerMetadata(
    issuerUrl.href,
    options,
    allowLocal,
  );
  const issuer = stringField(server, "issuer") ?? issuerUrl.href;
  const issuerCheck = requireHttpsOrLocal(issuer, "discovery", allowLocal);
  if (issuerCheck.origin !== issuerUrl.origin) {
    throw new CorosOAuthError("discovery", "COROS OAuth issuer mismatch.");
  }
  const sameOrigin = (raw: string | null, kind: CorosOAuthErrorKind) => {
    if (!raw) return null;
    const url = requireHttpsOrLocal(raw, kind, allowLocal);
    if (url.origin !== issuerUrl.origin) {
      throw new CorosOAuthError(kind, "COROS OAuth endpoint is not on the issuer host.");
    }
    return url.href;
  };

  const authorizationEndpoint = sameOrigin(
    stringField(server, "authorization_endpoint"),
    "discovery",
  );
  const tokenEndpoint = sameOrigin(
    stringField(server, "token_endpoint"),
    "discovery",
  );
  if (!authorizationEndpoint || !tokenEndpoint) {
    throw new CorosOAuthError("discovery", "COROS OAuth endpoints are missing.");
  }
  const responseTypes = stringListField(server, "response_types_supported");
  if (responseTypes.length > 0 && !responseTypes.includes("code")) {
    throw new CorosOAuthError("discovery", "COROS does not support authorization code.");
  }
  const challengeMethods = stringListField(
    server,
    "code_challenge_methods_supported",
  );
  if (challengeMethods.length > 0 && !challengeMethods.includes("S256")) {
    throw new CorosOAuthError("discovery", "COROS does not support PKCE S256.");
  }
  return {
    issuer: issuerCheck.href,
    authorizationEndpoint,
    tokenEndpoint,
    revocationEndpoint: sameOrigin(
      stringField(server, "revocation_endpoint"),
      "discovery",
    ),
    registrationEndpoint: sameOrigin(
      stringField(server, "registration_endpoint"),
      "discovery",
    ),
    resource: resourceUrl.href,
    scopes: [...COROS_SCOPES],
  };
}

/**
 * Register this app as a public OAuth client for the callback URL. COROS
 * returns the same client for the same name and redirect URI.
 */
export async function registerCorosOAuthClient(
  registrationEndpoint: string,
  redirectUri: string,
  options: CorosOAuthFetchOptions = {},
): Promise<CorosOAuthClient> {
  const allowLocal = allowLocalOAuth();
  const endpoint = requireHttpsOrLocal(registrationEndpoint, "registration", allowLocal);
  const { status, body } = await fetchJsonLimited(
    endpoint.href,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        client_name: COROS_CLIENT_NAME,
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: COROS_SCOPE,
      }),
    },
    options,
    "registration",
  );
  if (status === 429) throw new CorosOAuthError("rate_limited");
  if (status < 200 || status >= 300) {
    throw new CorosOAuthError(
      "registration",
      status === 0
        ? "COROS registration did not answer."
        : `COROS client registration failed (${status}).`,
    );
  }
  const record = asRecord(body);
  const clientId = record ? stringField(record, "client_id") : null;
  if (!clientId || !/^[A-Za-z0-9._~-]{4,200}$/.test(clientId)) {
    throw new CorosOAuthError("registration", "COROS did not return a client ID.");
  }
  return { clientId, tokenAuthMethod: "none" };
}

export function buildCorosAuthorizeUrl(input: {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  resource: string;
  scope?: string;
}): string {
  const url = new URL(input.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", input.scope ?? COROS_SCOPE);
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("resource", input.resource);
  return url.toString();
}

function parseTokenSet(body: unknown, previousRefresh: string | null): CorosTokenSet {
  const record = asRecord(body);
  const accessToken = record ? stringField(record, "access_token") : null;
  if (!record || !accessToken) {
    throw new CorosOAuthError("token", "COROS did not return an access token.");
  }
  const refreshToken = stringField(record, "refresh_token") ?? previousRefresh;
  const expiresInRaw = record.expires_in;
  const expiresIn =
    typeof expiresInRaw === "number" && Number.isFinite(expiresInRaw) && expiresInRaw > 0
      ? Math.floor(expiresInRaw)
      : typeof expiresInRaw === "string" && /^\d+$/.test(expiresInRaw)
        ? Number(expiresInRaw)
        : 3_600;
  const now = Math.floor(Date.now() / 1_000);
  return {
    accessToken,
    refreshToken,
    expiresAt: now + Math.max(60, expiresIn - 60),
    scope: stringField(record, "scope") ?? stringField(record, "scopes"),
    tokenType: stringField(record, "token_type") ?? "Bearer",
  };
}

async function postTokenForm(
  tokenEndpoint: string,
  form: URLSearchParams,
  options: CorosOAuthFetchOptions,
): Promise<{ status: number; body: unknown }> {
  return fetchJsonLimited(
    tokenEndpoint,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: form.toString(),
    },
    options,
    "network",
  );
}

function oauthErrorCode(body: unknown): string | null {
  const record = asRecord(body);
  if (!record) return null;
  return stringField(record, "error");
}

/** Exchange an authorization code for access and refresh tokens. */
export async function exchangeCorosCode(input: {
  tokenEndpoint: string;
  code: string;
  redirectUri: string;
  clientId: string;
  codeVerifier: string;
  resource: string;
  options?: CorosOAuthFetchOptions;
}): Promise<CorosTokenSet> {
  const allowLocal = allowLocalOAuth();
  const endpoint = requireHttpsOrLocal(input.tokenEndpoint, "token", allowLocal);
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: input.clientId,
    code_verifier: input.codeVerifier,
    resource: input.resource,
  });
  const { status, body } = await postTokenForm(endpoint.href, form, input.options ?? {});
  if (status === 200) return parseTokenSet(body, null);
  if (status === 429) throw new CorosOAuthError("rate_limited");
  if (status === 400 || status === 401) {
    throw new CorosOAuthError("token", oauthErrorCode(body) ?? "token rejected");
  }
  if (status === 0) throw new CorosOAuthError("network");
  throw new CorosOAuthError("upstream");
}

/** Refresh an access token. COROS rotates the refresh token on each refresh. */
export async function refreshCorosToken(input: {
  tokenEndpoint: string;
  refreshToken: string;
  clientId: string;
  resource: string;
  options?: CorosOAuthFetchOptions;
}): Promise<CorosTokenSet> {
  const allowLocal = allowLocalOAuth();
  let endpoint: URL;
  try {
    endpoint = requireHttpsOrLocal(input.tokenEndpoint, "config", allowLocal);
  } catch {
    throw new CorosOAuthError("config");
  }
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: input.refreshToken,
    client_id: input.clientId,
    resource: input.resource,
  });
  let result: { status: number; body: unknown };
  try {
    result = await postTokenForm(endpoint.href, form, input.options ?? {});
  } catch (error) {
    if (error instanceof CorosOAuthError) {
      if (error.kind === "network") throw new CorosOAuthError("network");
      throw new CorosOAuthError("upstream");
    }
    throw new CorosOAuthError("network");
  }
  const { status, body } = result;
  if (status === 200) {
    try {
      return parseTokenSet(body, input.refreshToken);
    } catch {
      throw new CorosOAuthError("upstream");
    }
  }
  if (status === 429) throw new CorosOAuthError("rate_limited");
  if (status === 400 || status === 401 || status === 403) {
    throw new CorosOAuthError("token", oauthErrorCode(body) ?? "refresh rejected");
  }
  if (status === 0) throw new CorosOAuthError("network");
  throw new CorosOAuthError("upstream");
}

/** Best-effort token revocation when a connection is removed. */
export async function revokeCorosToken(input: {
  revocationEndpoint: string | null;
  token: string;
  clientId: string;
  options?: CorosOAuthFetchOptions;
}): Promise<boolean> {
  if (!input.revocationEndpoint) return false;
  let endpoint: URL;
  try {
    endpoint = requireHttpsOrLocal(
      input.revocationEndpoint,
      "discovery",
      allowLocalOAuth(),
    );
  } catch {
    return false;
  }
  try {
    const form = new URLSearchParams({
      token: input.token,
      token_type_hint: "refresh_token",
      client_id: input.clientId,
    });
    const { status } = await fetchJsonLimited(
      endpoint.href,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: form.toString(),
      },
      input.options ?? {},
      "network",
    );
    return status >= 200 && status < 300;
  } catch {
    return false;
  }
}
