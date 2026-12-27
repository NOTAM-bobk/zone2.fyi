import { NextResponse } from "next/server";
import { readAccountSession } from "@/lib/account/route-helpers";
import { billingErrorResponse } from "@/lib/billing/http";
import { listInvoicesForAccount } from "@/lib/billing/service";
import { jsonError } from "@/lib/http";
import { billingReadLimiter } from "@/lib/security/rate-limit";

function noStoreJson(payload: unknown): NextResponse {
  const response = NextResponse.json(payload);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Vary", "Cookie");
  return response;
}

/**
 * Recent Stripe invoices for the signed-in account, with links to Stripe's
 * hosted invoice page and PDF. Empty when there is no billing customer yet.
 */
export async function GET() {
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to see invoices.",
    );
  }
  const limit = billingReadLimiter.check(session.account.id);
  if (!limit.allowed) {
    return jsonError(
      429,
      "rate_limited",
      "Too many requests. Wait a minute, then try again.",
      { headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }
  try {
    const { available, invoices } = await listInvoicesForAccount(
      session.account.id,
    );
    return noStoreJson({ ok: true, available, invoices });
  } catch (error) {
    return billingErrorResponse(error);
  }
}
