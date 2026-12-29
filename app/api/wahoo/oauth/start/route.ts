import { NextResponse, type NextRequest } from "next/server";
import {
  buildWahooAuthorizeUrl,
  getWahooConfig,
  resolveWahooRedirectUri,
} from "@/lib/wahoo/config";
import {
  createWahooOAuthState,
  createWahooOAuthStateToken,
  WAHOO_OAUTH_COOKIE,
  wahooOAuthStateCookieOptions,
  type WahooReturnTo,
} from "@/lib/wahoo/oauth-state";
import { connectRateLimiter } from "@/lib/security/rate-limit";
import { readSessionFromCookies } from "@/lib/session-server";

export const dynamic = "force-dynamic";

function safeReturnTo(value: string | null): WahooReturnTo {
  return value === "/onboarding" ? "/onboarding" : "/settings";
}

function finish(
  request: NextRequest,
  returnTo: WahooReturnTo,
  params: Record<string, string>,
): NextResponse {
  const url = new URL(returnTo, request.nextUrl.origin);
  url.search = "";
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  if (returnTo === "/onboarding") url.searchParams.set("step", "wearable");
  const response = NextResponse.redirect(url, 303);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function errorRedirect(
  request: NextRequest,
  returnTo: WahooReturnTo,
  reason: string,
): NextResponse {
  return finish(request, returnTo, { wahoo: "error", reason });
}

export async function GET(request: NextRequest) {
  const returnTo = safeReturnTo(request.nextUrl.searchParams.get("returnTo"));
  const session = await readSessionFromCookies();
  if (!session) {
    return NextResponse.redirect(new URL("/", request.nextUrl.origin), 303);
  }
  if (session.demo) return errorRedirect(request, returnTo, "demo");
  if (!session.account) return errorRedirect(request, returnTo, "account");

  const config = getWahooConfig();
  const redirectUri = config ? resolveWahooRedirectUri(config) : null;
  if (!config || !redirectUri) {
    return errorRedirect(request, returnTo, "config");
  }

  const limit = connectRateLimiter.check(`wahooOAuth:${session.sid}`);
  if (!limit.allowed) return errorRedirect(request, returnTo, "rate");

  try {
    const state = createWahooOAuthState();
    const stateToken = await createWahooOAuthStateToken({ state, returnTo });
    const authorizeUrl = buildWahooAuthorizeUrl({
      clientId: config.clientId,
      redirectUri,
      state,
    });
    const response = NextResponse.redirect(authorizeUrl, 302);
    response.headers.set("Cache-Control", "no-store");
    response.cookies.set(
      WAHOO_OAUTH_COOKIE,
      stateToken,
      wahooOAuthStateCookieOptions(),
    );
    return response;
  } catch {
    return errorRedirect(request, returnTo, "server");
  }
}
