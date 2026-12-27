import { NextResponse, type NextRequest } from "next/server";
import {
  isStripeConfigured,
  stripeWebhookSecret,
} from "@/lib/billing/config";
import { verifyStripeSignature } from "@/lib/billing/signature";
import {
  handleStripeWebhookEvent,
  parseStripeWebhookEvent,
} from "@/lib/billing/webhooks";
import { jsonError } from "@/lib/http";

const MAX_WEBHOOK_BYTES = 262_144;

/**
 * Stripe webhook endpoint. The signature in `Stripe-Signature` is verified
 * against the raw request body before any event is read. Stripe sends events
 * with no session cookie, so the signature is the only authorization.
 */
export async function POST(request: NextRequest) {
  const secret = stripeWebhookSecret();
  if (!secret || !isStripeConfigured()) {
    return jsonError(
      503,
      "billing_not_configured",
      "Billing is not set up on this deployment.",
    );
  }

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return jsonError(400, "validation_error", "Unreadable billing event.");
  }
  if (!raw || raw.length > MAX_WEBHOOK_BYTES) {
    return jsonError(
      raw ? 413 : 400,
      "validation_error",
      "Unreadable billing event.",
    );
  }

  const check = await verifyStripeSignature({
    payload: raw,
    header: request.headers.get("stripe-signature"),
    secret,
  });
  if (!check.ok) {
    return jsonError(
      400,
      "invalid_signature",
      "The billing event signature did not match.",
    );
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(raw) as unknown;
  } catch {
    return jsonError(400, "validation_error", "Unreadable billing event.");
  }
  const event = parseStripeWebhookEvent(parsedRaw);
  if (!event) {
    return jsonError(400, "validation_error", "Unreadable billing event.");
  }

  try {
    await handleStripeWebhookEvent(event);
  } catch (error) {
    // Non-2xx makes Stripe retry later. Never log event payloads or keys.
    console.warn(
      "Stripe webhook could not be processed:",
      error instanceof Error ? error.name : "error",
    );
    return jsonError(
      500,
      "webhook_failed",
      "Could not process the billing event.",
    );
  }

  const response = NextResponse.json({ received: true });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
