import { NextResponse, type NextRequest } from "next/server";
import { readAccountSession } from "@/lib/account/route-helpers";
import { AccountStoreError } from "@/lib/account/supabase";
import { requestOrigin } from "@/lib/public-api/http";
import {
  AUTH_CODE_TTL_SECONDS,
  oauthError,
  redirectWithParams,
  validateAuthorizeRequest,
} from "@/lib/public-api/oauth";
import {
  createOAuthCodeRecord,
  findOAuthClient,
  type StoredOAuthClient,
} from "@/lib/public-api/store";
import { generateOpaqueToken } from "@/lib/public-api/tokens";
import { getClientIp, oauthFlowLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";

export const dynamic = "force-dynamic";

function redirectTo(url: string, status = 303): NextResponse {
  const response = NextResponse.redirect(url, status);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/**
 * POST /api/oauth/authorize
 * Handles the consent form from /oauth/authorize. On allow, creates a
 * one-time authorization code and returns to the app's redirect URI.
 */
export async function POST(request: NextRequest) {
  const limit = oauthFlowLimiter.check(getClientIp(request));
  if (!limit.allowed) {
    return oauthError(
      429,
      "too_many_requests",
      "Too many sign-in attempts. Wait a minute, then try again.",
      { "Retry-After": String(limit.retryAfterSeconds) },
    );
  }
  if (!isSameOriginRequest(request)) {
    return oauthError(
      403,
      "access_denied",
      "The sign-in form came from another site. Start again from the app.",
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return oauthError(400, "invalid_request", "Could not read the sign-in form.");
  }
  const field = (name: string): string | null => {
    const value = form.get(name);
    return typeof value === "string" ? value : null;
  };

  let validation;
  try {
    validation = await validateAuthorizeRequest(findOAuthClient, {
      clientId: field("client_id"),
      redirectUri: field("redirect_uri"),
      responseType: field("response_type"),
      scope: field("scope"),
      state: field("state"),
      codeChallenge: field("code_challenge"),
      codeChallengeMethod: field("code_challenge_method"),
    });
  } catch (error) {
    if (error instanceof AccountStoreError) {
      return oauthError(
        503,
        "temporarily_unavailable",
        "Sign-in is not ready on this server yet. Try again in a moment.",
      );
    }
    return oauthError(500, "server_error", "Could not check the app. Try again.");
  }
  if (!validation.ok) {
    if (validation.redirectUri && validation.kind !== "client" && validation.kind !== "redirect") {
      return redirectTo(
        redirectWithParams(validation.redirectUri, {
          error: validation.error,
          error_description: validation.message,
          state: validation.state,
        }),
      );
    }
    return oauthError(400, validation.error, validation.message);
  }
  const { client, redirectUri, scopes, state, codeChallenge } = validation;

  if (field("decision") !== "allow") {
    return redirectTo(
      redirectWithParams(redirectUri, {
        error: "access_denied",
        error_description: "The user cancelled sign-in.",
        state,
      }),
    );
  }

  const session = await readAccountSession();
  if (!session) {
    const next = new URLSearchParams();
    next.set("client_id", client.clientId);
    next.set("redirect_uri", redirectUri);
    next.set("response_type", "code");
    next.set("scope", scopes.join(" "));
    if (state) next.set("state", state);
    next.set("code_challenge", codeChallenge);
    next.set("code_challenge_method", "S256");
    const loginUrl = new URL("/login", requestOrigin(request));
    loginUrl.searchParams.set("next", `/oauth/authorize?${next.toString()}`);
    return redirectTo(loginUrl.toString());
  }

  try {
    const code = await generateOpaqueToken("z2c", 32);
    await createOAuthCodeRecord({
      codeHash: code.hash,
      clientId: client.clientId,
      accountId: session.account.id,
      redirectUri,
      scopes,
      codeChallenge,
      expiresAt: new Date(Date.now() + AUTH_CODE_TTL_SECONDS * 1_000).toISOString(),
    });
    return redirectTo(redirectWithParams(redirectUri, { code: code.token, state }));
  } catch (error) {
    const failed: StoredOAuthClient = client;
    const response = redirectTo(
      redirectWithParams(redirectUri, {
        error: "server_error",
        error_description: `Could not finish sign-in for ${failed.name}. Try again.`,
        state,
      }),
    );
    void error;
    return response;
  }
}
