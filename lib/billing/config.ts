import {
  PLAN_OFFERS,
  type BillingInterval,
  type PaidPlanId,
  type PlanOffer,
  type PlanOfferId,
} from "@/lib/billing/catalog";

/**
 * Server-only Stripe configuration read from environment variables.
 * Secret keys stay on the server; never import this into client components.
 * Prefer a restricted key (rk_) with only the permissions billing needs.
 */

const SECRET_KEY_PATTERN = /^(sk|rk)_(test|live)_[A-Za-z0-9_]{8,}$/;
const PRICE_ID_PATTERN = /^price_[A-Za-z0-9_]{3,120}$/;
const PORTAL_CONFIGURATION_PATTERN = /^bpc_[A-Za-z0-9_]{3,120}$/;

function readEnv(name: string): string {
  return process.env[name]?.trim() ?? "";
}

/** Stripe API secret key (test or live). Null when unset or malformed. */
export function stripeSecretKey(): string | null {
  const value = readEnv("STRIPE_SECRET_KEY");
  return SECRET_KEY_PATTERN.test(value) ? value : null;
}

/** Stripe webhook signing secret. Null when unset or malformed. */
export function stripeWebhookSecret(): string | null {
  const value = readEnv("STRIPE_WEBHOOK_SECRET");
  if (!value.startsWith("whsec_") || value.length < 16 || /\s/.test(value)) {
    return null;
  }
  return value;
}

export function isStripeConfigured(): boolean {
  return stripeSecretKey() !== null;
}

export function isStripeWebhookConfigured(): boolean {
  return stripeWebhookSecret() !== null;
}

/** Stripe Price ID for one catalog offer, or null when it is not set. */
export function stripePriceId(offerId: PlanOfferId): string | null {
  const offer = PLAN_OFFERS.find((item) => item.id === offerId);
  if (!offer) return null;
  const value = readEnv(offer.priceEnvKey);
  return PRICE_ID_PATTERN.test(value) ? value : null;
}

/** Offers that have a Stripe Price ID configured and can be bought now. */
export function configuredOffers(): { offer: PlanOffer; priceId: string }[] {
  const result: { offer: PlanOffer; priceId: string }[] = [];
  for (const offer of PLAN_OFFERS) {
    const priceId = stripePriceId(offer.id);
    if (priceId) result.push({ offer, priceId });
  }
  return result;
}

/** The catalog offer that owns a Stripe Price ID. */
export function offerForPriceId(priceId: string): PlanOffer | null {
  if (!PRICE_ID_PATTERN.test(priceId)) return null;
  for (const offer of PLAN_OFFERS) {
    if (stripePriceId(offer.id) === priceId) return offer;
  }
  return null;
}

/** Paid plan for a Stripe Price ID. Used when webhooks sync subscriptions. */
export function planForPriceId(priceId: string): PaidPlanId | null {
  return offerForPriceId(priceId)?.plan ?? null;
}

/** Billing interval for a Stripe Price ID, when its offer is configured. */
export function intervalForPriceId(priceId: string): BillingInterval | null {
  return offerForPriceId(priceId)?.interval ?? null;
}

/** Optional Customer Portal configuration saved in the Stripe Dashboard. */
export function stripePortalConfigurationId(): string | null {
  const value = readEnv("STRIPE_PORTAL_CONFIGURATION_ID");
  return PORTAL_CONFIGURATION_PATTERN.test(value) ? value : null;
}
