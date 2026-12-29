import { NextResponse, type NextRequest } from "next/server";
import { persistConnectionKeys } from "@/lib/account/connections";
import {
  hasCorosScope,
  normalizeCorosMcpUrl,
  resolveCorosRedirectUri,
} from "@/lib/coros/config";
import { CorosOAuthError } from "@/lib/coros/errors";
import {
  exchangeCorosCode,
  normalizeCorosOAuthUrl,
  revokeCorosToken,
  type CorosTokenSet,
} from "@/lib/coros/oauth";
import {
  clearCorosOAuthStateCookieOptions,
  COROS_OAUTH_COOKIE,
  readCorosOAuthStateToken,
  type CorosReturnTo,
} from "@/lib/coros/oauth-state";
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
  response.cookies.set(
    COROS_OAUTH_COOKIE,
    "",
    clearCorosOAuthStateCookieOptions(),
  );
  return response;
}

function errorFinish(
  request: NextRequest,
  returnTo: CorosReturnTo,
  reason: string,
): NextResponse {
  return finish(request, returnTo, { coros: "error", reason });
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const pending = await readCorosOAuthStateToken(
    request.cookies.get(COROS_OAUTH_COOKIE)?.value,
  );
  const returnTo: CorosReturnTo = pending?.returnTo ?? "/settings";
  const oauthError = query.get("error");
  if (oauthError) {
    return errorFinish(
      request,
      returnTo,
      oauthError === "access_denied" ? "denied" : "auth",
    );
  }
  const code = query.get("code");
  const state = query.get("state");
  if (!pending || !state || !sameValue(pending.state, state)) {
    return errorFinish(request, returnTo, "state");
  }
  if (!code) return errorFinish(request, returnTo, "denied");

  const session = await readSessionFromCookies();
  if (!session) return errorFinish(request, returnTo, "state");
  if (session.demo) return errorFinish(request, returnTo, "demo");
  if (!session.account) return errorFinish(request, returnTo, "account");

  const mcpUrl = normalizeCorosMcpUrl(pending.mcpUrl);
  const currentRedirect = resolveCorosRedirectUri(request);
  if (!mcpUrl || !currentRedirect || currentRedirect !== pending.redirectUri) {
    return errorFinish(request, returnTo, "config");
  }

  let tokenEndpoint: string;
  let revocationEndpoint: string | null;
  let resource: string;
  try {
    tokenEndpoint = normalizeCorosOAuthUrl(pending.tokenEndpoint);
    revocationEndpoint = pending.revocationEndpoint
      ? normalizeCorosOAuthUrl(pending.revocationEndpoint)
      : null;
    resource = normalizeCorosOAuthUrl(pending.resource, { allowSearch: true });
  } catch {
    return errorFinish(request, returnTo, "config");
  }

  let exchanged: CorosTokenSet | null = null;
  try {
    exchanged = await exchangeCorosCode({
      tokenEndpoint,
      code,
      redirectUri: pending.redirectUri,
      clientId: pending.clientId,
      codeVerifier: pending.verifier,
      resource,
    });
    const grantedScope = exchanged.scope ?? query.get("scope");
    if (grantedScope && !hasCorosScope(grantedScope)) {
      await revokeCorosToken({
        revocationEndpoint,
        token: exchanged.refreshToken ?? exchanged.accessToken,
        clientId: pending.clientId,
      }).catch(() => false);
      return errorFinish(request, returnTo, "scope");
    }
    if (!exchanged.refreshToken) {
      await revokeCorosToken({
        revocationEndpoint,
        token: exchanged.accessToken,
        clientId: pending.clientId,
      }).catch(() => false);
      return errorFinish(request, returnTo, "token");
    }

    const nextCredentials = sessionCredentials(session);
    nextCredentials.corosAccessToken = exchanged.accessToken;
    nextCredentials.corosRefreshToken = exchanged.refreshToken;
    nextCredentials.corosExpiresAt = exchanged.expiresAt;
    nextCredentials.corosConnectedAt = Math.floor(Date.now() / 1_000);
    nextCredentials.corosClientId = pending.clientId;
    nextCredentials.corosMcpUrl = mcpUrl;
    nextCredentials.corosTokenEndpoint = tokenEndpoint;
    nextCredentials.corosResource = resource;
    nextCredentials.corosScope = grantedScope || pending.scope;
    if (revocationEndpoint) {
      nextCredentials.corosRevocationEndpoint = revocationEndpoint;
    } else {
      delete nextCredentials.corosRevocationEndpoint;
    }

    await persistConnectionKeys(session, nextCredentials);
    const token = await createSessionToken(nextCredentials);
    const response = finish(request, returnTo, { coros: "connected" });
    response.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions());
    return response;
  } catch (error) {
    if (exchanged) {
      await revokeCorosToken({
        revocationEndpoint,
        token: exchanged.refreshToken ?? exchanged.accessToken,
        clientId: pending.clientId,
      }).catch(() => false);
    }
    if (error instanceof CorosOAuthError) {
      if (error.kind === "rate_limited") {
        return errorFinish(request, returnTo, "rate");
      }
      if (error.kind === "token") return errorFinish(request, returnTo, "auth");
    }
    return errorFinish(request, returnTo, "server");
  }
}
