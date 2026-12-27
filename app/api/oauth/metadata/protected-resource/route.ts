import { SITE_URL } from "@/lib/content/site";
import { oauthJson, oauthPreflight } from "@/lib/public-api/oauth";
import { API_SCOPES } from "@/lib/public-api/scopes";

export const dynamic = "force-static";

/**
 * OAuth 2.0 protected resource metadata (RFC 9728).
 * Served at /.well-known/oauth-protected-resource by a rewrite.
 */
export function GET() {
  const response = oauthJson({
    resource: `${SITE_URL}/api/v1`,
    authorization_servers: [SITE_URL],
    scopes_supported: API_SCOPES,
    bearer_methods_supported: ["header"],
    resource_documentation: `${SITE_URL}/developers`,
  });
  response.headers.set("Cache-Control", "public, max-age=3600");
  return response;
}

export function OPTIONS() {
  return oauthPreflight();
}
