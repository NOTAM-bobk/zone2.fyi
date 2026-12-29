import { NextResponse, type NextRequest } from "next/server";
import { persistConnectionKeys } from "@/lib/account/connections";
import { parseWearableProviderId, type WearableProviderId } from "@/lib/wearables/catalog";
import {
  getWearableConfig,
  hasWearableScope,
  resolveWearableRedirectUri,
} from "@/lib/wearables/config";
import { WearableApiError, WearableTokenError } from "@/lib/wearables/errors";
import {
  clearWearableOAuthStateCookieOptions,
  readWearableOAuthStateToken,
  wearableOAuthCookieName,
  type WearableReturnTo,
} from "@/lib/wearables/oauth-state";
import { registerPolarUser } from "@/lib/wearables/providers/polar";
import { withWearableConnection } from "@/lib/wearables/session";
import { exchangeWearableCode } from "@/lib/wearables/tokens";
import { readSessionFromCookies } from "@/lib/session-server";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  sessionCookieOptions,
  sessionCredentials,
} from "@/lib/session";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ provider: string }> };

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
  provider: WearableProviderId,
  returnTo: WearableReturnTo,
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
    wearableOAuthCookieName(provider),
    "",
    clearWearableOAuthStateCookieOptions(provider),
  );
  return response;
}

async function resolveIdentity(
  provider: WearableProviderId,
  accessToken: string,
  accountId: string,
  tokenUserId: string | null,
  signal: AbortSignal,
): Promise<string | null> {
  if (provider === "polar") {
    // Polar AccessLink needs this app's member registered before data reads.
    return registerPolarUser(accessToken, accountId, { signal });
  }
  if (provider === "withings") return tokenUserId;
  return tokenUserId;
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { provider: rawProvider } = await context.params;
  const provider = parseWearableProviderId(rawProvider);
  if (!provider) {
    return NextResponse.redirect(new URL("/settings", request.nextUrl.origin), 303);
  }
  const query = request.nextUrl.searchParams;
  const pending = await readWearableOAuthStateToken(
    provider,
    request.cookies.get(wearableOAuthCookieName(provider))?.value,
  );
  const returnTo: WearableReturnTo = pending?.returnTo ?? "/settings";
  const errorFinish = (reason: string) =>
    finish(request, provider, returnTo, { [provider]: "error", reason });

  if (query.get("error")) {
    return errorFinish(
      query.get("error") === "access_denied" ? "denied" : "auth",
    );
  }

  const code = query.get("code") ?? "";
  const state = query.get("state") ?? "";
  if (!pending || !code || !state || !sameValue(pending.state, state)) {
    return errorFinish("state");
  }

  const session = await readSessionFromCookies();
  if (!session) return errorFinish("state");
  if (session.demo) return errorFinish("demo");
  if (!session.account) return errorFinish("account");

  const config = getWearableConfig(provider);
  const redirectUri = config
    ? resolveWearableRedirectUri(provider, request, config)
    : null;
  if (!config || !redirectUri) return errorFinish("config");

  try {
    const exchange = await exchangeWearableCode(provider, code, redirectUri, {
      signal: request.signal,
    });
    const grantedScope = exchange.scope ?? query.get("scope");
    if (grantedScope && !hasWearableScope(provider, grantedScope)) {
      return errorFinish("scope");
    }
    if (!exchange.refreshToken) return errorFinish("token");

    let userId: string | null;
    try {
      userId = await resolveIdentity(
        provider,
        exchange.accessToken,
        session.account.id,
        exchange.userId,
        request.signal,
      );
    } catch (error) {
      if (error instanceof WearableApiError) {
        if (error.kind === "rate_limited") return errorFinish("rate");
        if (error.kind === "unauthorized") return errorFinish("auth");
        return errorFinish("link");
      }
      return errorFinish("link");
    }

    const nextCredentials = withWearableConnection(
      sessionCredentials(session),
      provider,
      {
        accessToken: exchange.accessToken,
        refreshToken: exchange.refreshToken,
        expiresAt: exchange.expiresAt,
        connectedAt: Math.floor(Date.now() / 1_000),
        ...(userId ? { userId: userId.slice(0, 128) } : {}),
      },
    );
    await persistConnectionKeys(session, nextCredentials);
    const token = await createSessionToken(nextCredentials);
    const response = finish(request, provider, returnTo, {
      [provider]: "connected",
    });
    response.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions());
    return response;
  } catch (error) {
    if (error instanceof WearableTokenError || error instanceof WearableApiError) {
      if (error.kind === "rate_limited") return errorFinish("rate");
      if (error.kind === "unauthorized") return errorFinish("auth");
      if (error.kind === "config") return errorFinish("config");
    }
    return errorFinish("server");
  }
}
