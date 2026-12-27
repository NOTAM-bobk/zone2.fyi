import { SITE_URL } from "@/lib/content/site";
import { oauthJson, oauthPreflight } from "@/lib/public-api/oauth";
import { API_SCOPES } from "@/lib/public-api/scopes";

export const dynamic = "force-static";

/**
 * OAuth 2.0 authorization server metadata (RFC 8414).
 * Served at /.well-known/oauth-authorization-server by a rewrite.
 */
export function GET() {
  const response = oauthJson({
    issuer: SITE_URL,
    authorization_endpoint: `${SITE_URL}/oauth/authorize`,
    token_endpoint: `${SITE_URL}/api/oauth/token`,
    registration_endpoint: `${SITE_URL}/api/oauth/register`,
    revocation_endpoint: `${SITE_URL}/api/oauth/revoke`,
    scopes_supported: API_SCOPES,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: [
      "client_secret_basic",
      "client_secret_post",
      "none",
    ],
    revocation_endpoint_auth_methods_supported: [
      "client_secret_basic",
      "client_secret_post",
      "none",
    ],
    code_challenge_methods_supported: ["S256"],
    service_documentation: `${SITE_URL}/developers`,
  });
  response.headers.set("Cache-Control", "public, max-age=3600");
  return response;
}

export function OPTIONS() {
  return oauthPreflight();
}
