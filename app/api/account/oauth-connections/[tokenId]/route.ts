import type { NextRequest } from "next/server";
import {
  accountErrorResponse,
  noStoreJson,
  rateLimitResponse,
  readAccountSession,
} from "@/lib/account/route-helpers";
import { jsonError } from "@/lib/http";
import { revokeOAuthConnectionForAccount } from "@/lib/public-api/store";
import { apiKeyManageLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * DELETE /api/account/oauth-connections/[tokenId]
 * Remove a third-party app's access to this account.
 */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ tokenId: string }> },
) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to manage app access.",
    );
  }
  const limit = apiKeyManageLimiter.check(`write:${session.account.id}`);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  const { tokenId } = await context.params;
  if (!UUID_PATTERN.test(tokenId)) {
    return jsonError(404, "not_found", "That app connection was not found.");
  }
  try {
    const revoked = await revokeOAuthConnectionForAccount(
      session.account.id,
      tokenId,
    );
    if (!revoked) {
      return jsonError(404, "not_found", "That app connection was not found.");
    }
    return noStoreJson({ ok: true });
  } catch (error) {
    return accountErrorResponse(error);
  }
}
