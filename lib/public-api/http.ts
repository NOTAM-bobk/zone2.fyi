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
