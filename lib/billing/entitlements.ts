import type {
  BillingInterval,
  PaidPlanId,
  PlanOfferId,
} from "@/lib/billing/catalog";

/**
 * Client-safe billing state and entitlement rules. The same file is used by
 * API routes (server-side checks) and Settings (what the athlete sees).
 */

export const SUBSCRIPTION_STATUSES = [
  "active",
  "trialing",
  "past_due",
  "unpaid",
  "canceled",
  "incomplete",
  "incomplete_expired",
  "paused",
] as const;

export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export type Entitlements = {
  plus: boolean;
  clubs: boolean;
};

export type SubscriptionView = {
  plan: PaidPlanId;
  status: SubscriptionStatus;
  interval: BillingInterval | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /** True while the subscription grants paid features. */
  active: boolean;
  /** True when a renewal payment failed and the athlete should update their card. */
  paymentIssue: boolean;
};

export type PlanOfferView = {
  id: PlanOfferId;
  plan: PaidPlanId;
  name: string;
  summary: string;
  features: readonly string[];
  interval: BillingInterval;
  amount: number;
  currency: "usd";
};

export type BillingView = {
  /** Stripe API keys are set on this deployment. */
  stripeReady: boolean;
  /** Billing tables were found and read. */
  storeReady: boolean;
  /** A Stripe customer is linked to this account. */
  hasCustomer: boolean;
  subscriptions: SubscriptionView[];
  entitlements: Entitlements;
  /** Plans that can be bought right now (Stripe Price ID configured). */
  offers: PlanOfferView[];
};

export type BillingInvoiceView = {
  id: string;
  number: string | null;
  status: string;
  paid: boolean;
  currency: string;
  total: number;
  amountPaid: number;
  createdAt: string;
  hostedUrl: string | null;
  pdfUrl: string | null;
};

export function parseSubscriptionStatus(
  value: unknown,
): SubscriptionStatus | null {
  return typeof value === "string" &&
    (SUBSCRIPTION_STATUSES as readonly string[]).includes(value)
    ? (value as SubscriptionStatus)
    : null;
}

/**
 * Access continues while Stripe retries a failed renewal (`past_due`) and ends
 * at `unpaid`, `canceled`, `paused`, or an incomplete checkout.
 */
export function subscriptionGrantsAccess(status: SubscriptionStatus): boolean {
  return status === "active" || status === "trialing" || status === "past_due";
}

export function entitlementsFromSubscriptions(
  subscriptions: readonly Pick<SubscriptionView, "plan" | "status">[],
): Entitlements {
  const entitlements: Entitlements = { plus: false, clubs: false };
  for (const subscription of subscriptions) {
    if (!subscriptionGrantsAccess(subscription.status)) continue;
    entitlements[subscription.plan] = true;
  }
  return entitlements;
}

export function hasEntitlement(
  entitlements: Entitlements,
  plan: PaidPlanId,
): boolean {
  return entitlements[plan];
}

export function emptyBillingView(input: {
  stripeReady: boolean;
  storeReady: boolean;
  offers: PlanOfferView[];
}): BillingView {
  return {
    stripeReady: input.stripeReady,
    storeReady: input.storeReady,
    hasCustomer: false,
    subscriptions: [],
    entitlements: { plus: false, clubs: false },
    offers: input.offers,
  };
}
