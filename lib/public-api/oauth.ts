import { NextResponse } from "next/server";
import {
  API_SCOPES,
  isApiScope,
  type ApiScope,
} from "@/lib/public-api/scopes";
import type { StoredOAuthClient } from "@/lib/public-api/store";
import { safeEqual, sha256Hex } from "@/lib/public-api/tokens";

/** Authorization codes live five minutes and work once. */
export const AUTH_CODE_TTL_SECONDS = 5 * 60;
/** OAuth access tokens live one hour. */
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
/** Refresh tokens live 30 days and rotate on each use. */
export const REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;

export const OAUTH_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

/**
 * Redirect URIs must use HTTPS, or plain HTTP on the local loopback for
 * native and development apps. Fragments and embedded credentials are not
 * allowed.
 */
export function isAllowedRedirectUri(raw: string): boolean {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 1000) {
    return false;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username || url.password || url.hash) return false;
  if (url.protocol === "https:") return true;
  if (url.protocol === "http:") {
    return (
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "[::1]"
    );
  }
  return false;
}

/** Append query parameters to a redirect URI that may already have some. */
export function redirectWithParams(
  redirectUri: string,
  params: Record<string, string | null | undefined>,
): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}

/**
 * Read the requested scopes. Omitted scope asks for profile:read only.
 * Returns null when any requested scope is unknown or none remain.
 */
export function parseRequestedScopes(
  raw: string | null | undefined,
): ApiScope[] | null {
  const text = (raw ?? "").trim();
  if (!text) return ["profile:read"];
  const requested = new Set<ApiScope>();
  for (const value of text.split(/\s+/)) {
    if (!isApiScope(value)) return null;
    requested.add(value);
  }
  const scopes = API_SCOPES.filter((scope) => requested.has(scope));
  return scopes.length > 0 ? scopes : null;
}

export type ClientCredentials = {
  clientId: string;
  clientSecret: string | null;
};

/**
 * Read client credentials from the Authorization: Basic header or from the
 * form body (client_id / client_secret).
 */
export function parseClientAuth(
  request: Request,
  form: URLSearchParams,
): ClientCredentials | null {
  const header = request.headers.get("authorization") ?? "";
  const basic = /^Basic\s+(\S+)$/i.exec(header.trim());
  if (basic?.[1]) {
    try {
      const decoded = atob(basic[1]);
      const separator = decoded.indexOf(":");
      if (separator <= 0) return null;
      const rawId = decoded.slice(0, separator);
      const rawSecret = decoded.slice(separator + 1);
      const clientId = decodeURIComponent(rawId.replace(/\+/g, " "));
      const clientSecret = decodeURIComponent(rawSecret.replace(/\+/g, " "));
      if (!clientId) return null;
      return { clientId, clientSecret: clientSecret || null };
    } catch {
      return null;
    }
  }
  const clientId = form.get("client_id")?.trim() ?? "";
  if (!clientId) return null;
  const clientSecret = form.get("client_secret");
  return { clientId, clientSecret: clientSecret ? clientSecret : null };
}

/** Check a client secret against the stored hash for the client's auth method. */
export async function verifyOAuthClient(
  client: StoredOAuthClient,
  credentials: ClientCredentials,
): Promise<boolean> {
  if (credentials.clientId !== client.clientId) return false;
  if (client.tokenEndpointAuthMethod === "none") {
    return client.clientSecretHash === null && !credentials.clientSecret;
  }
  if (!client.clientSecretHash || !credentials.clientSecret) return false;
  const hash = await sha256Hex(credentials.clientSecret);
  return safeEqual(hash, client.clientSecretHash);
}

/** A validated authorization request from query or form fields. */
export type AuthorizeRequestInput = {
  clientId: string | null;
  redirectUri: string | null;
  responseType: string | null;
  scope: string | null;
  state: string | null;
  codeChallenge: string | null;
  codeChallengeMethod: string | null;
};

export type AuthorizeValidation =
  | {
      ok: true;
      client: StoredOAuthClient;
      redirectUri: string;
      scopes: ApiScope[];
      state: string | null;
      codeChallenge: string;
    }
  | {
      ok: false;
      kind: "client" | "redirect" | "request";
      error: string;
      message: string;
      /** Set when the redirect URI is trusted, so errors can return to the app. */
      redirectUri?: string;
      state?: string | null;
    };

const PKCE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43,128}$/;

/**
 * Check an authorization request against the client and its redirect URIs.
 * Shared by the consent page (GET) and the consent form handler (POST).
 */
export async function validateAuthorizeRequest(
  findClient: (clientId: string) => Promise<StoredOAuthClient | null>,
  input: AuthorizeRequestInput,
): Promise<AuthorizeValidation> {
  const clientId = (input.clientId ?? "").trim();
  const redirectUri = (input.redirectUri ?? "").trim();
  const state = input.state !== null && input.state.length <= 512 ? input.state : null;
  if (!clientId) {
    return {
      ok: false,
      kind: "client",
      error: "invalid_request",
      message: "The app did not say which client is asking.",
    };
  }
  const client = await findClient(clientId);
  if (!client) {
    return {
      ok: false,
      kind: "client",
      error: "invalid_client",
      message: "This app is not registered with zone2.fyi. Check its client_id.",
    };
  }
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
    return {
      ok: false,
      kind: "redirect",
      error: "invalid_request",
      message: "The redirect URI does not match a URI registered for this app.",
    };
  }
  const trusted = { redirectUri, state };
  if ((input.state ?? "").length > 512) {
    return {
      ok: false,
      kind: "request",
      ...trusted,
      error: "invalid_request",
      message: "The state value is too long.",
    };
  }
  if (input.responseType !== "code") {
    return {
      ok: false,
      kind: "request",
      ...trusted,
      error: "unsupported_response_type",
      message: "Use response_type=code.",
    };
  }
  const scopes = parseRequestedScopes(input.scope);
  if (!scopes) {
    return {
      ok: false,
      kind: "request",
      ...trusted,
      error: "invalid_scope",
      message: `Ask for scopes from this list: ${API_SCOPES.join(", ")}.`,
    };
  }
  const challenge = (input.codeChallenge ?? "").trim();
  if (
    input.codeChallengeMethod !== "S256" ||
    !PKCE_CHALLENGE_PATTERN.test(challenge)
  ) {
    return {
      ok: false,
      kind: "request",
      ...trusted,
      error: "invalid_request",
      message: "PKCE with code_challenge_method=S256 is required.",
    };
  }
  return { ok: true, client, redirectUri, scopes, state, codeChallenge: challenge };
}

export function oauthJson(
  payload: unknown,
  status = 200,
  headers: Record<string, string> = {},
): NextResponse {
  const response = NextResponse.json(payload, { status });
  response.headers.set("Cache-Control", "no-store");
  for (const [key, value] of Object.entries(OAUTH_CORS_HEADERS)) {
    response.headers.set(key, value);
  }
  for (const [key, value] of Object.entries(headers)) {
    response.headers.set(key, value);
  }
  return response;
}

/** OAuth 2.0 error response: { error, error_description }. */
export function oauthError(
  status: number,
  error: string,
  description: string,
  headers: Record<string, string> = {},
): NextResponse {
  return oauthJson(
    { error, error_description: description },
    status,
    headers,
  );
}

export function oauthPreflight(): NextResponse {
  const response = new NextResponse(null, { status: 204 });
  for (const [key, value] of Object.entries(OAUTH_CORS_HEADERS)) {
    response.headers.set(key, value);
  }
  response.headers.set("Access-Control-Max-Age", "600");
  return response;
}
