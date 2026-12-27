import type { NextRequest } from "next/server";
import {
  accountErrorResponse,
  noStoreJson,
  rateLimitResponse,
  readAccountSession,
} from "@/lib/account/route-helpers";
import { jsonError } from "@/lib/http";
import { revokeApiKey } from "@/lib/public-api/store";
import { apiKeyManageLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";

const ACCOUNT_ID_OR_KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** DELETE /api/account/api-keys/[keyId]: revoke one of your API keys. */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ keyId: string }> },
) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to revoke an API key.",
    );
  }
  const limit = apiKeyManageLimiter.check(`write:${session.account.id}`);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  const { keyId } = await context.params;
  if (!ACCOUNT_ID_OR_KEY_PATTERN.test(keyId)) {
    return jsonError(404, "not_found", "That API key was not found.");
  }
  try {
    const revoked = await revokeApiKey(session.account.id, keyId);
    if (!revoked) {
      return jsonError(404, "not_found", "That API key was not found.");
    }
    return noStoreJson({ ok: true });
  } catch (error) {
    return accountErrorResponse(error);
  }
}
