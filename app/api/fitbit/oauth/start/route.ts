import { NextResponse, type NextRequest } from "next/server";
import {
  buildFitbitAuthorizeUrl,
  getFitbitConfig,
  resolveFitbitRedirectUri,
} from "@/lib/fitbit/config";
import {
  createFitbitOAuthState,
  createFitbitOAuthStateToken,
  FITBIT_OAUTH_COOKIE,
  fitbitOAuthStateCookieOptions,
  type FitbitReturnTo,
} from "@/lib/fitbit/oauth-state";
import { connectRateLimiter } from "@/lib/security/rate-limit";
import { readSessionFromCookies } from "@/lib/session-server";

export const dynamic = "force-dynamic";

function safeReturnTo(value: string | null): FitbitReturnTo {
  return value === "/onboarding" ? "/onboarding" : "/settings";
}

function finish(
  request: NextRequest,
  returnTo: FitbitReturnTo,
  params: Record<string, string>,
): NextResponse {
  const url = new URL(returnTo, request.nextUrl.origin);
  url.search = "";
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  // Send the person back to the wearable step in onboarding.
  if (returnTo === "/onboarding") url.searchParams.set("step", "wearable");
  const response = NextResponse.redirect(url, 303);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function errorRedirect(
  request: NextRequest,
  returnTo: FitbitReturnTo,
  reason: string,
): NextResponse {
  return finish(request, returnTo, { fitbit: "error", reason });
}

export async function GET(request: NextRequest) {
  const returnTo = safeReturnTo(request.nextUrl.searchParams.get("returnTo"));
  const session = await readSessionFromCookies();
  if (!session) {
    return NextResponse.redirect(new URL("/", request.nextUrl.origin), 303);
  }
  if (session.demo) return errorRedirect(request, returnTo, "demo");
  if (!session.account) return errorRedirect(request, returnTo, "account");

  const config = getFitbitConfig();
  const redirectUri = config ? resolveFitbitRedirectUri(request, config) : null;
  if (!config || !redirectUri) {
    return errorRedirect(request, returnTo, "config");
  }

  const limit = connectRateLimiter.check(`fitbitOAuth:${session.sid}`);
  if (!limit.allowed) return errorRedirect(request, returnTo, "rate");

  try {
    const state = createFitbitOAuthState();
    const stateToken = await createFitbitOAuthStateToken({ state, returnTo });
    const authorizeUrl = buildFitbitAuthorizeUrl({
      clientId: config.clientId,
      redirectUri,
      state,
    });
    const response = NextResponse.redirect(authorizeUrl, 302);
    response.headers.set("Cache-Control", "no-store");
    response.cookies.set(
      FITBIT_OAUTH_COOKIE,
      stateToken,
      fitbitOAuthStateCookieOptions(),
    );
    return response;
  } catch {
    return errorRedirect(request, returnTo, "server");
  }
}
