import { NextResponse } from "next/server";

/**
 * Response helpers for the public API v1.
 *
 * Every response is uncached and allows any origin, so browser-based apps can
 * call the API with a Bearer token. Credentials are never accepted from
 * cookies, so `Access-Control-Allow-Origin: *` is safe here.
 */

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

function firstHeaderValue(value: string | null): string | null {
  return value?.split(",")[0]?.trim() || null;
}

/**
 * Public origin for redirects back to this site. Prefers the forwarded host
 * when a proxy or preview sets it, so people are never sent to an internal
 * bind address such as 0.0.0.0.
 */
export function requestOrigin(request: Request): string {
  const fallback = new URL(request.url);
  const host =
    firstHeaderValue(request.headers.get("x-forwarded-host")) ??
    firstHeaderValue(request.headers.get("host"));
  const protoHeader = firstHeaderValue(
    request.headers.get("x-forwarded-proto"),
  );
  const proto = (protoHeader ?? fallback.protocol.replace(":", "")).toLowerCase();
  const safeProto =
    proto === "https" || proto === "http"
      ? proto
      : fallback.protocol.replace(":", "");
  const safeHost =
    host && /^[A-Za-z0-9.:\[\]-]{1,255}$/.test(host) ? host : fallback.host;
  try {
    return new URL(`${safeProto}://${safeHost}`).origin;
  } catch {
    return fallback.origin;
  }
}

export function publicApiJson(
  payload: unknown,
  status = 200,
  headers: Record<string, string> = {},
): NextResponse {
  const response = NextResponse.json(payload, { status });
  response.headers.set("Cache-Control", "no-store");
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    response.headers.set(key, value);
  }
  for (const [key, value] of Object.entries(headers)) {
    response.headers.set(key, value);
  }
  return response;
}

export function publicApiError(
  status: number,
  code: string,
  message: string,
  options: { headers?: Record<string, string> } = {},
): NextResponse {
  return publicApiJson(
    { error: { code, message } },
    status,
    options.headers,
  );
}

export function publicApiPreflight(): NextResponse {
  const response = new NextResponse(null, { status: 204 });
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    response.headers.set(key, value);
  }
  response.headers.set("Access-Control-Max-Age", "600");
  return response;
}
