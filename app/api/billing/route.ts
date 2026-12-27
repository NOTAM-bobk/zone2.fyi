import { NextResponse } from "next/server";
import { readAccountSession } from "@/lib/account/route-helpers";
import { loadBillingView } from "@/lib/billing/service";
import { jsonError } from "@/lib/http";
import { billingReadLimiter } from "@/lib/security/rate-limit";

function noStoreJson(payload: unknown): NextResponse {
  const response = NextResponse.json(payload);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Vary", "Cookie");
  return response;
}

/** Current plan, subscriptions, and available offers for the signed-in account. */
export async function GET() {
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to manage billing.",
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
  const billing = await loadBillingView(session.account.id);
  return noStoreJson({ ok: true, billing });
}
