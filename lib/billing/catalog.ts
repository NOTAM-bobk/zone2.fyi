/**
 * Client-safe plan and offer catalog for zone2.fyi billing.
 *
 * One Stripe Product exists per paid plan (Plus, Clubs). Each Product has one
 * Price per billing interval. Prices are in cents (USD). Keep the amounts and
 * lookup keys in step with scripts/stripe-setup.mjs.
 */

export type PaidPlanId = "plus" | "clubs";
export type BillingInterval = "month" | "year";
export type PlanOfferId = "plus_monthly" | "plus_yearly" | "clubs_monthly";

export type PlanOffer = {
  id: PlanOfferId;
  plan: PaidPlanId;
  interval: BillingInterval;
  /** Price in cents (USD). */
  amount: number;
  currency: "usd";
  /** Server env var that holds the Stripe Price ID for this offer. */
  priceEnvKey: string;
  /** Stripe Price lookup_key used by scripts/stripe-setup.mjs. */
  lookupKey: string;
};

export const PLAN_OFFERS: readonly PlanOffer[] = [
  {
    id: "plus_monthly",
    plan: "plus",
    interval: "month",
    amount: 500,
    currency: "usd",
    priceEnvKey: "STRIPE_PRICE_PLUS_MONTHLY",
    lookupKey: "zone2_plus_month",
  },
  {
    id: "plus_yearly",
    plan: "plus",
    interval: "year",
    amount: 4800,
    currency: "usd",
    priceEnvKey: "STRIPE_PRICE_PLUS_YEARLY",
    lookupKey: "zone2_plus_year",
  },
  {
    id: "clubs_monthly",
    plan: "clubs",
    interval: "month",
    amount: 400,
    currency: "usd",
    priceEnvKey: "STRIPE_PRICE_CLUBS_MONTHLY",
    lookupKey: "zone2_clubs_month",
  },
];

export const PLAN_INFO: Record<
  PaidPlanId,
  { name: string; summary: string; features: readonly string[] }
> = {
  plus: {
    name: "Plus",
    summary: "For athletes who want the hosted AI and background automations.",
    features: [
      "AI coach when zone2.fyi provides the AI key",
      "Automations that run while the site is closed",
      "New power tools as they launch",
    ],
  },
  clubs: {
    name: "Clubs",
    summary: "Club rosters, shared sessions, and club chat for coaches.",
    features: [
      "Club rosters and groups",
      "Shared sessions and plans",
      "Club chat for rides, runs, and races",
    ],
  },
};

export function isPaidPlanId(value: unknown): value is PaidPlanId {
  return value === "plus" || value === "clubs";
}

export function isPlanOfferId(value: unknown): value is PlanOfferId {
  return PLAN_OFFERS.some((offer) => offer.id === value);
}

export function planOfferById(value: unknown): PlanOffer | null {
  return PLAN_OFFERS.find((offer) => offer.id === value) ?? null;
}
