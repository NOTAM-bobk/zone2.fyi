import type { NextRequest } from "next/server";
import { noStoreJson, readAccountSession } from "@/lib/account/route-helpers";
import { billingErrorResponse } from "@/lib/billing/http";
import { requestOrigin, startPortal } from "@/lib/billing/service";
import { jsonError } from "@/lib/http";
import { billingWriteLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";

/**
 * Open the Stripe Customer Portal for the signed-in account: update the card,
 * switch plans, or cancel. Returns the hosted Portal URL to redirect to.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to manage billing.",
    );
  }
  const limit = billingWriteLimiter.check(session.account.id);
  if (!limit.allowed) {
    return jsonError(
      429,
      "rate_limited",
      "Too many billing requests. Wait a minute, then try again.",
      { headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  try {
    const { url } = await startPortal({
      account: session.account,
      origin: requestOrigin(request),
    });
    return noStoreJson({ ok: true, url });
  } catch (error) {
    return billingErrorResponse(error);
  }
}
