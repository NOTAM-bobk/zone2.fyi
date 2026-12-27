import type { NextRequest } from "next/server";
import { z } from "zod";
import { AccountStoreError } from "@/lib/account/supabase";
import {
  isAllowedRedirectUri,
  oauthError,
  oauthJson,
  oauthPreflight,
} from "@/lib/public-api/oauth";
import { API_SCOPES } from "@/lib/public-api/scopes";
import {
  createOAuthClientRecord,
  type OAuthClientAuthMethod,
} from "@/lib/public-api/store";
import { generateOpaqueToken, randomToken } from "@/lib/public-api/tokens";
import {
  getClientIp,
  oauthRegisterLimiter,
} from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16_384;

const registerSchema = z
  .object({
    client_name: z.string().trim().min(1).max(80),
    redirect_uris: z.array(z.string()).min(1).max(10),
    description: z.string().trim().max(400).optional(),
    client_uri: z.string().trim().max(300).optional(),
    token_endpoint_auth_method: z
      .enum(["client_secret_basic", "client_secret_post", "none"])
      .optional(),
  })
  .strict();

function isValidHomepageUrl(raw: string): boolean {
  if (!raw) return true;
  try {
    const url = new URL(raw);
    if (url.username || url.password) return false;
    if (url.protocol === "https:") return true;
    return (
      url.protocol === "http:" &&
      (url.hostname === "localhost" ||
        url.hostname === "127.0.0.1" ||
        url.hostname === "[::1]")
    );
  } catch {
    return false;
  }
}

/**
 * POST /api/oauth/register
 * Dynamic client registration (RFC 7591). Apps register a name and redirect
 * URIs, then use the returned client_id and client_secret with the
 * authorization code flow.
 */
export async function POST(request: NextRequest) {
  const limit = oauthRegisterLimiter.check(getClientIp(request));
  if (!limit.allowed) {
    return oauthError(
      429,
      "too_many_requests",
      "Too many app registrations. Wait a few minutes, then try again.",
      { "Retry-After": String(limit.retryAfterSeconds) },
    );
  }

  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("application/json")) {
    return oauthError(
      415,
      "invalid_client_metadata",
      "Send the app details as a JSON body.",
    );
  }
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return oauthError(413, "invalid_client_metadata", "The request is too large.");
  }
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return oauthError(400, "invalid_client_metadata", "Could not read the request.");
  }
  if (raw.length > MAX_BODY_BYTES) {
    return oauthError(413, "invalid_client_metadata", "The request is too large.");
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return oauthError(400, "invalid_client_metadata", "Send a valid JSON body.");
  }
  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return oauthError(
      400,
      "invalid_client_metadata",
      issue?.message ?? "Check the app name and redirect URIs.",
    );
  }

  const redirectUris = Array.from(new Set(parsed.data.redirect_uris));
  if (redirectUris.some((uri) => !isAllowedRedirectUri(uri))) {
    return oauthError(
      400,
      "invalid_redirect_uri",
      "Redirect URIs must use HTTPS, or HTTP on localhost for local apps.",
    );
  }
  const homepageUrl = parsed.data.client_uri ?? "";
  if (!isValidHomepageUrl(homepageUrl)) {
    return oauthError(
      400,
      "invalid_client_metadata",
      "client_uri must be an HTTPS address.",
    );
  }

  const method: OAuthClientAuthMethod =
    parsed.data.token_endpoint_auth_method ?? "client_secret_basic";
  const clientId = `z2c_${randomToken(24)}`;
  const secret =
    method === "none" ? null : await generateOpaqueToken("z2s", 32);

  try {
    const client = await createOAuthClientRecord({
      clientId,
      clientSecretHash: secret?.hash ?? null,
      tokenEndpointAuthMethod: method,
      name: parsed.data.client_name,
      description: parsed.data.description ?? "",
      homepageUrl,
      redirectUris,
    });
    return oauthJson(
      {
        client_id: client.clientId,
        ...(secret ? { client_secret: secret.token } : {}),
        client_id_issued_at: Math.floor(Date.now() / 1_000),
        ...(secret ? { client_secret_expires_at: 0 } : {}),
        client_name: client.name,
        ...(client.description ? { description: client.description } : {}),
        ...(client.homepageUrl ? { client_uri: client.homepageUrl } : {}),
        redirect_uris: client.redirectUris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: client.tokenEndpointAuthMethod,
        scope: API_SCOPES.join(" "),
      },
      201,
    );
  } catch (error) {
    if (error instanceof AccountStoreError) {
      if (
        error.code === "account_store_not_configured" ||
        error.code === "account_store_not_ready"
      ) {
        return oauthError(
          503,
          "temporarily_unavailable",
          "App registration is not ready on this server yet.",
        );
      }
    }
    return oauthError(
      500,
      "server_error",
      "Could not register the app. Try again in a moment.",
    );
  }
}

export function OPTIONS() {
  return oauthPreflight();
}
