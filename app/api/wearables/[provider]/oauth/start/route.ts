import { NextResponse, type NextRequest } from "next/server";
import { WEARABLE_NAME, parseWearableProviderId } from "@/lib/wearables/catalog";
import {
  buildWearableAuthorizeUrl,
  getWearableConfig,
  resolveWearableRedirectUri,
} from "@/lib/wearables/config";
import {
  createWearableOAuthState,
  createWearableOAuthStateToken,
  wearableOAuthCookieName,
  wearableOAuthStateCookieOptions,
  type WearableReturnTo,
} from "@/lib/wearables/oauth-state";
import { connectRateLimiter } from "@/lib/security/rate-limit";
import { readSessionFromCookies } from "@/lib/session-server";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ provider: string }> };

function safeReturnTo(value: string | null): WearableReturnTo {
  return value === "/onboarding" ? "/onboarding" : "/settings";
}

function finish(
  request: NextRequest,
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
  return response;
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { provider: rawProvider } = await context.params;
  const returnTo = safeReturnTo(request.nextUrl.searchParams.get("returnTo"));
  const provider = parseWearableProviderId(rawProvider);
  if (!provider) {
    return NextResponse.redirect(new URL("/settings", request.nextUrl.origin), 303);
  }
  const errorRedirect = (reason: string) =>
    finish(request, returnTo, { [provider]: "error", reason });

  const session = await readSessionFromCookies();
  if (!session) {
    return NextResponse.redirect(new URL("/", request.nextUrl.origin), 303);
  }
  if (session.demo) return errorRedirect("demo");
  if (!session.account) return errorRedirect("account");

  const config = getWearableConfig(provider);
  const redirectUri = config
    ? resolveWearableRedirectUri(provider, request, config)
    : null;
  if (!config || !redirectUri) return errorRedirect("config");

  const limit = connectRateLimiter.check(`${provider}OAuth:${session.sid}`);
  if (!limit.allowed) return errorRedirect("rate");

  try {
    const state = createWearableOAuthState();
    const stateToken = await createWearableOAuthStateToken(provider, {
      state,
      returnTo,
    });
    const authorizeUrl = buildWearableAuthorizeUrl(provider, {
      clientId: config.clientId,
      redirectUri,
      state,
    });
    const response = NextResponse.redirect(authorizeUrl, 302);
    response.headers.set("Cache-Control", "no-store");
    response.cookies.set(
      wearableOAuthCookieName(provider),
      stateToken,
      wearableOAuthStateCookieOptions(provider),
    );
    return response;
  } catch {
    // Keep the provider name visible for logs without leaking any secret.
    void WEARABLE_NAME[provider];
    return errorRedirect("server");
  }
}
