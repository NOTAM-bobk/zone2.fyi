import { NextResponse, type NextRequest } from "next/server";
import { persistConnectionKeys } from "@/lib/account/connections";
import {
  getFitbitConfig,
  hasFitbitScope,
  resolveFitbitRedirectUri,
} from "@/lib/fitbit/config";
import { FitbitHealthError, FitbitTokenError } from "@/lib/fitbit/errors";
import {
  clearFitbitOAuthStateCookieOptions,
  FITBIT_OAUTH_COOKIE,
  readFitbitOAuthStateToken,
  type FitbitReturnTo,
} from "@/lib/fitbit/oauth-state";
import { getFitbitIdentity } from "@/lib/fitbit/server";
import {
  exchangeFitbitCode,
  revokeFitbitToken,
} from "@/lib/fitbit/tokens";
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
  response.cookies.set(
    FITBIT_OAUTH_COOKIE,
    "",
    clearFitbitOAuthStateCookieOptions(),
  );
  return response;
}

function errorFinish(
  request: NextRequest,
  returnTo: FitbitReturnTo,
  reason: string,
): NextResponse {
  return finish(request, returnTo, { fitbit: "error", reason });
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const pending = await readFitbitOAuthStateToken(
    request.cookies.get(FITBIT_OAUTH_COOKIE)?.value,
  );
  const returnTo: FitbitReturnTo = pending?.returnTo ?? "/settings";

  if (query.get("error")) {
    return errorFinish(request, returnTo, "denied");
  }

  const code = query.get("code") ?? "";
  const state = query.get("state") ?? "";
  if (!pending || !code || !state || state !== pending.state) {
    return errorFinish(request, returnTo, "state");
  }

  const session = await readSessionFromCookies();
  if (!session) return errorFinish(request, returnTo, "state");
  if (session.demo) return errorFinish(request, returnTo, "demo");

  const config = getFitbitConfig();
  const redirectUri = config ? resolveFitbitRedirectUri(request, config) : null;
  if (!config || !redirectUri) {
    return errorFinish(request, returnTo, "config");
  }

  let exchangedAccessToken: string | null = null;
  try {
    const exchange = await exchangeFitbitCode(code, redirectUri);
    exchangedAccessToken = exchange.accessToken;
    const grantedScope = exchange.scope ?? query.get("scope");
    if (!hasFitbitScope(grantedScope)) {
      await revokeFitbitToken(exchange.accessToken).catch(() => false);
      return errorFinish(request, returnTo, "scope");
    }

    const refreshToken =
      exchange.refreshToken ?? session.fitbitRefreshToken ?? null;
    if (!refreshToken) {
      await revokeFitbitToken(exchange.accessToken).catch(() => false);
      return errorFinish(request, returnTo, "token");
    }

    // Google Health answers 400 ACCOUNT_NOT_LINKED when the Google Account
    // has no Google Health profile yet. Do not save the connection then.
    const identity = await getFitbitIdentity(exchange.accessToken);

    const nextCredentials = sessionCredentials(session);
    nextCredentials.fitbitAccessToken = exchange.accessToken;
    nextCredentials.fitbitRefreshToken = refreshToken;
    nextCredentials.fitbitExpiresAt = exchange.expiresAt;
    nextCredentials.fitbitConnectedAt = Math.floor(Date.now() / 1_000);
    if (identity.healthUserId) {
      nextCredentials.fitbitHealthUserId = identity.healthUserId;
    } else {
      delete nextCredentials.fitbitHealthUserId;
    }
    if (identity.legacyUserId) {
      nextCredentials.fitbitLegacyUserId = identity.legacyUserId;
    } else {
      delete nextCredentials.fitbitLegacyUserId;
    }

    await persistConnectionKeys(session, nextCredentials);
    const token = await createSessionToken(nextCredentials);
    const response = finish(request, returnTo, { fitbit: "connected" });
    response.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions());
    return response;
  } catch (error) {
    if (exchangedAccessToken) {
      await revokeFitbitToken(exchangedAccessToken).catch(() => false);
    }
    if (
      error instanceof FitbitHealthError &&
      error.kind === "account_not_linked"
    ) {
      return errorFinish(request, returnTo, "account_not_linked");
    }
    let reason = "server";
    if (error instanceof FitbitTokenError) {
      if (error.kind === "rate_limited") reason = "rate";
      else if (error.kind === "unauthorized") reason = "auth";
      else if (error.kind === "config") reason = "config";
    } else if (error instanceof FitbitHealthError) {
      if (error.kind === "rate_limited") reason = "rate";
      else if (error.kind === "forbidden" || error.kind === "unauthorized") {
        reason = "scope";
      }
    }
    return errorFinish(request, returnTo, reason);
  }
}
