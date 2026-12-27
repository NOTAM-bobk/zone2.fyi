import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  noStoreJson,
  readAccountSession,
  readJsonBody,
} from "@/lib/account/route-helpers";
import { billingErrorResponse } from "@/lib/billing/http";
import { requestOrigin, startCheckout } from "@/lib/billing/service";
import { jsonError } from "@/lib/http";
import { billingWriteLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";

const checkoutBodySchema = z
  .object({
    offer: z.enum(["plus_monthly", "plus_yearly", "clubs_monthly"]),
  })
  .strict();

/**
 * Start a Stripe Checkout Session for one paid plan offer. Returns the hosted
 * Checkout URL; the browser redirects there. Plan access is granted only by
 * the webhook, never by this response.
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
      "Sign in to your zone2 account to start a plan.",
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

  const parsedBody = await readJsonBody(request, 2_048);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = checkoutBodySchema.safeParse(parsedBody.body);
  if (!parsed.success) {
    return jsonError(400, "validation_error", "Choose a plan to continue.", {
      field: "offer",
    });
  }

  try {
    const { url } = await startCheckout({
      account: session.account,
      offerId: parsed.data.offer,
      origin: requestOrigin(request),
    });
    return noStoreJson({ ok: true, url });
  } catch (error) {
    return billingErrorResponse(error);
  }
}
