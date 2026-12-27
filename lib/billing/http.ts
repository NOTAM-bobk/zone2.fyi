import type { NextResponse } from "next/server";
import { BillingError } from "@/lib/billing/errors";
import { jsonError } from "@/lib/http";

/** Map billing failures to short JSON errors. Unknown errors stay generic. */
export function billingErrorResponse(error: unknown): NextResponse {
  if (error instanceof BillingError) {
    return jsonError(error.status, error.code, error.message);
  }
  return jsonError(
    500,
    "billing_error",
    "Something went wrong with billing. Try again.",
  );
}
