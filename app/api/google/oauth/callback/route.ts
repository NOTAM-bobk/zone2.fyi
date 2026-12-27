import { NextResponse, type NextRequest } from "next/server";
import { persistConnectionKeys } from "@/lib/account/connections";
import {
  getGoogleConnectionConfig,
  hasGoogleScope,
  resolveGoogleRedirectUri,
  type GoogleConnectionKind,
} from "@/lib/google/config";
import {
  clearGoogleOAuthStateCookieOptions,
  GOOGLE_OAUTH_COOKIE,
  readGoogleOAuthStateToken,
  type GoogleReturnTo,
} from "@/lib/google/oauth-state";
import { googleNoticeParam } from "@/lib/google/session";
import { exchangeGoogleCode, GoogleTokenError } from "@/lib/google/tokens";
import { readSessionFromCookies } from "@/lib/session-server";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  sessionCookieOptions,
  sessionCredentials,
} from "@/lib/session";

export const dynamic = "force-dynamic";

function finish(
  request: NextRequest,
  returnTo: GoogleReturnTo,
  kind: GoogleConnectionKind,
  params: Record<string, string>,
): NextResponse {
  const url = new URL(returnTo, request.nextUrl.origin);
  url.search = "";
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  // Send the person back to the Google step in onboarding.
  if (returnTo === "/onboarding") url.searchParams.set("step", "google");
  const response = NextResponse.redirect(url, 303);
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set(
    GOOGLE_OAUTH_COOKIE,
    "",
    clearGoogleOAuthStateCookieOptions(),
  );
  return response;
}

function errorFinish(
  request: NextRequest,
  returnTo: GoogleReturnTo,
  kind: GoogleConnectionKind,
  reason: string,
): NextResponse {
  return finish(request, returnTo, kind, {
    [googleNoticeParam(kind)]: "error",
    reason,
  });
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const pending = await readGoogleOAuthStateToken(
    request.cookies.get(GOOGLE_OAUTH_COOKIE)?.value,
  );
  const kind: GoogleConnectionKind = pending?.kind ?? "tasks";
  const returnTo: GoogleReturnTo = pending?.returnTo ?? "/settings";

  if (query.get("error")) {
    return errorFinish(request, returnTo, kind, "denied");
  }

  const code = query.get("code") ?? "";
  const state = query.get("state") ?? "";
  if (!pending || !code || !state || state !== pending.state) {
    return errorFinish(request, returnTo, kind, "state");
  }

  const session = await readSessionFromCookies();
  if (!session) return errorFinish(request, returnTo, pending.kind, "state");
  if (session.demo) return errorFinish(request, returnTo, pending.kind, "demo");

  const config = getGoogleConnectionConfig();
  const redirectUri = config ? resolveGoogleRedirectUri(request, config) : null;
  if (!config || !redirectUri) {
    return errorFinish(request, returnTo, pending.kind, "config");
  }

  try {
    const exchange = await exchangeGoogleCode(code, redirectUri);
    const grantedScope = exchange.scope ?? query.get("scope");
    if (!grantedScope || !hasGoogleScope(grantedScope, pending.kind)) {
      return errorFinish(request, returnTo, pending.kind, "scope");
    }

    const nextCredentials = sessionCredentials(session);
    const connectedAt = Math.floor(Date.now() / 1_000);
    if (pending.kind === "tasks") {
      const refreshToken =
        exchange.refreshToken ?? session.googleTasksRefreshToken ?? null;
      if (!refreshToken) {
        return errorFinish(request, returnTo, pending.kind, "token");
      }
      nextCredentials.googleTasksAccessToken = exchange.accessToken;
      nextCredentials.googleTasksRefreshToken = refreshToken;
      nextCredentials.googleTasksExpiresAt = exchange.expiresAt;
      nextCredentials.googleTasksConnectedAt = connectedAt;
    } else {
      const refreshToken =
        exchange.refreshToken ?? session.googleCalendarRefreshToken ?? null;
      if (!refreshToken) {
        return errorFinish(request, returnTo, pending.kind, "token");
      }
      nextCredentials.googleCalendarAccessToken = exchange.accessToken;
      nextCredentials.googleCalendarRefreshToken = refreshToken;
      nextCredentials.googleCalendarExpiresAt = exchange.expiresAt;
      nextCredentials.googleCalendarConnectedAt = connectedAt;
    }

    await persistConnectionKeys(session, nextCredentials);
    const token = await createSessionToken(nextCredentials);
    const response = finish(request, returnTo, pending.kind, {
      [googleNoticeParam(pending.kind)]: "connected",
    });
    response.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions());
    return response;
  } catch (error) {
    let reason = "server";
    if (error instanceof GoogleTokenError) {
      if (error.kind === "rate_limited") reason = "rate";
      else if (error.kind === "unauthorized") reason = "auth";
      else if (error.kind === "config") reason = "config";
    }
    return errorFinish(request, returnTo, pending.kind, reason);
  }
}
