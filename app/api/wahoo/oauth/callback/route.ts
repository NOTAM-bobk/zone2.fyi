import { NextResponse, type NextRequest } from "next/server";
import { persistConnectionKeys } from "@/lib/account/connections";
import {
  getWahooConfig,
  hasWahooScope,
  resolveWahooRedirectUri,
} from "@/lib/wahoo/config";
import { WahooApiError, WahooTokenError } from "@/lib/wahoo/errors";
import {
  clearWahooOAuthStateCookieOptions,
  readWahooOAuthStateToken,
  WAHOO_OAUTH_COOKIE,
  type WahooReturnTo,
} from "@/lib/wahoo/oauth-state";
import { getWahooUser } from "@/lib/wahoo/server";
import { linkWahooAccount } from "@/lib/wahoo/store";
import {
  exchangeWahooCode,
  revokeWahooPermissions,
} from "@/lib/wahoo/tokens";
import { readSessionFromCookies } from "@/lib/session-server";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  sessionCookieOptions,
  sessionCredentials,
} from "@/lib/session";

export const dynamic = "force-dynamic";

function sameValue(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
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
  response.cookies.set(
    WAHOO_OAUTH_COOKIE,
    "",
    clearWahooOAuthStateCookieOptions(),
  );
  return response;
}

function errorFinish(
  request: NextRequest,
  returnTo: WahooReturnTo,
  reason: string,
): NextResponse {
  return finish(request, returnTo, { wahoo: "error", reason });
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const pending = await readWahooOAuthStateToken(
    request.cookies.get(WAHOO_OAUTH_COOKIE)?.value,
  );
  const returnTo: WahooReturnTo = pending?.returnTo ?? "/settings";

  if (query.get("error")) {
    return errorFinish(
      request,
      returnTo,
      query.get("error") === "access_denied" ? "denied" : "auth",
    );
  }

  const code = query.get("code") ?? "";
  const state = query.get("state") ?? "";
  if (!pending || !code || !state || !sameValue(pending.state, state)) {
    return errorFinish(request, returnTo, "state");
  }

  const session = await readSessionFromCookies();
  if (!session) return errorFinish(request, returnTo, "state");
  if (session.demo) return errorFinish(request, returnTo, "demo");
  if (!session.account) return errorFinish(request, returnTo, "account");

  const config = getWahooConfig();
  const redirectUri = config ? resolveWahooRedirectUri(config) : null;
  if (!config || !redirectUri) {
    return errorFinish(request, returnTo, "config");
  }

  let exchangedAccessToken: string | null = null;
  let saved = false;
  try {
    const exchange = await exchangeWahooCode(code, redirectUri);
    exchangedAccessToken = exchange.accessToken;
    const grantedScope = exchange.scope ?? query.get("scope");
    if (grantedScope && !hasWahooScope(grantedScope)) {
      await revokeWahooPermissions(exchange.accessToken).catch(() => false);
      return errorFinish(request, returnTo, "scope");
    }

    const refreshToken =
      exchange.refreshToken ?? session.wahooRefreshToken ?? null;
    if (!refreshToken) {
      await revokeWahooPermissions(exchange.accessToken).catch(() => false);
      return errorFinish(request, returnTo, "token");
    }

    const identity = await getWahooUser({ accessToken: exchange.accessToken });
    try {
      await linkWahooAccount(session.account.id, identity.id);
    } catch {
      await revokeWahooPermissions(exchange.accessToken).catch(() => false);
      return errorFinish(request, returnTo, "link");
    }

    const nextCredentials = sessionCredentials(session);
    nextCredentials.wahooAccessToken = exchange.accessToken;
    nextCredentials.wahooRefreshToken = refreshToken;
    nextCredentials.wahooExpiresAt = exchange.expiresAt;
    nextCredentials.wahooConnectedAt = Math.floor(Date.now() / 1_000);
    nextCredentials.wahooUserId = identity.id;

    await persistConnectionKeys(session, nextCredentials);
    saved = true;
    const token = await createSessionToken(nextCredentials);
    const response = finish(request, returnTo, { wahoo: "connected" });
    response.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions());
    return response;
  } catch (error) {
    if (exchangedAccessToken && !saved) {
      await revokeWahooPermissions(exchangedAccessToken).catch(() => false);
    }
    let reason = "server";
    if (error instanceof WahooTokenError || error instanceof WahooApiError) {
      if (error.kind === "rate_limited") reason = "rate";
      else if (error.kind === "unauthorized" || error.kind === "forbidden") {
        reason = "auth";
      } else if (error.kind === "config") reason = "config";
    }
    return errorFinish(request, returnTo, reason);
  }
}
