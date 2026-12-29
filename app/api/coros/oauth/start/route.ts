import { NextResponse, type NextRequest } from "next/server";
import {
  COROS_SCOPE,
  corosMcpUrlForRegion,
  resolveCorosRedirectUri,
} from "@/lib/coros/config";
import { CorosOAuthError } from "@/lib/coros/errors";
import {
  buildCorosAuthorizeUrl,
  createCorosOAuthState,
  createCorosPkcePair,
  discoverCorosOAuth,
  registerCorosOAuthClient,
} from "@/lib/coros/oauth";
import {
  COROS_OAUTH_COOKIE,
  corosOAuthStateCookieOptions,
  createCorosOAuthStateToken,
  type CorosReturnTo,
} from "@/lib/coros/oauth-state";
import { connectRateLimiter } from "@/lib/security/rate-limit";
import { readSessionFromCookies } from "@/lib/session-server";

export const dynamic = "force-dynamic";

function safeReturnTo(value: string | null): CorosReturnTo {
  return value === "/onboarding" ? "/onboarding" : "/settings";
}

function finish(
  request: NextRequest,
  returnTo: CorosReturnTo,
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
  returnTo: CorosReturnTo,
  reason: string,
): NextResponse {
  return finish(request, returnTo, { coros: "error", reason });
}

export async function GET(request: NextRequest) {
  const returnTo = safeReturnTo(request.nextUrl.searchParams.get("returnTo"));
  const session = await readSessionFromCookies();
  if (!session) {
    return NextResponse.redirect(new URL("/", request.nextUrl.origin), 303);
  }
  if (session.demo) return errorRedirect(request, returnTo, "demo");
  if (!session.account) return errorRedirect(request, returnTo, "account");

  const redirectUri = resolveCorosRedirectUri(request);
  if (!redirectUri) return errorRedirect(request, returnTo, "config");

  const limit = connectRateLimiter.check(`corosOAuth:${session.sid}`);
  if (!limit.allowed) return errorRedirect(request, returnTo, "rate");

  const mcpUrl = corosMcpUrlForRegion(request.nextUrl.searchParams.get("region"));

  try {
    const server = await discoverCorosOAuth(mcpUrl);
    if (!server.registrationEndpoint) {
      throw new CorosOAuthError(
        "registration",
        "COROS does not offer client registration.",
      );
    }
    const client = await registerCorosOAuthClient(
      server.registrationEndpoint,
      redirectUri,
    );
    const state = createCorosOAuthState();
    const pkce = await createCorosPkcePair();
    const stateToken = await createCorosOAuthStateToken({
      state,
      verifier: pkce.verifier,
      returnTo,
      clientId: client.clientId,
      mcpUrl,
      resource: server.resource,
      tokenEndpoint: server.tokenEndpoint,
      revocationEndpoint: server.revocationEndpoint,
      redirectUri,
      scope: COROS_SCOPE,
    });
    const authorizeUrl = buildCorosAuthorizeUrl({
      authorizationEndpoint: server.authorizationEndpoint,
      clientId: client.clientId,
      redirectUri,
      state,
      codeChallenge: pkce.challenge,
      resource: server.resource,
      scope: COROS_SCOPE,
    });
    const response = NextResponse.redirect(authorizeUrl, 302);
    response.headers.set("Cache-Control", "no-store");
    response.cookies.set(
      COROS_OAUTH_COOKIE,
      stateToken,
      corosOAuthStateCookieOptions(),
    );
    return response;
  } catch (error) {
    if (error instanceof CorosOAuthError) {
      if (error.kind === "rate_limited") {
        return errorRedirect(request, returnTo, "rate");
      }
      if (error.kind === "registration") {
        return errorRedirect(request, returnTo, "registration");
      }
      if (error.kind === "discovery") {
        return errorRedirect(request, returnTo, "discovery");
      }
    }
    return errorRedirect(request, returnTo, "server");
  }
}
