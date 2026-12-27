import { z } from "zod";
import { AccountStoreError } from "@/lib/account/supabase";
import {
  isPaidPlanId,
  type BillingInterval,
  type PaidPlanId,
} from "@/lib/billing/catalog";
import { intervalForPriceId, planForPriceId } from "@/lib/billing/config";
import { parseSubscriptionStatus } from "@/lib/billing/entitlements";
import {
  getStripeClient,
  StripeApiError,
  type StripeCharge,
  type StripeInvoice,
  type StripeInvoicePayment,
  type StripeList,
  type StripeSubscription,
} from "@/lib/billing/stripe";
import {
  findAccountIdByStripeCustomer,
  recordBillingEvent,
  upsertBillingSubscription,
  type BillingEventRecord,
  type StoredSubscription,
} from "@/lib/billing/store";

/**
 * Stripe webhook handling for subscriptions and invoices.
 *
 * Every subscription event re-reads the subscription from Stripe so late or
 * repeated deliveries always store Stripe's current state. Customers link to
 * accounts through mytempo_billing_customers (first-class Stripe IDs); the
 * subscription metadata is only a fallback for subscriptions created outside
 * checkout.
 */

export const STRIPE_WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.payment_action_required",
  "charge.refunded",
  "charge.dispute.created",
  "radar.early_fraud_warning.created",
] as const;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SUBSCRIPTION_EVENT_TYPES: ReadonlySet<string> = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
]);

const INVOICE_EVENT_TYPES: ReadonlySet<string> = new Set([
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.payment_action_required",
]);

const stripeWebhookEventSchema = z.object({
  id: z.string().startsWith("evt_").max(120),
  type: z.string().min(1).max(120),
  created: z.number().int().optional(),
  data: z.object({ object: z.record(z.string(), z.unknown()) }),
});

export type StripeWebhookEvent = {
  id: string;
  type: string;
  created?: number;
  data: { object: Record<string, unknown> };
};

export function parseStripeWebhookEvent(raw: unknown): StripeWebhookEvent | null {
  const parsed = stripeWebhookEventSchema.safeParse(raw);
  if (!parsed.success) return null;
  return {
    id: parsed.data.id,
    type: parsed.data.type,
    ...(parsed.data.created !== undefined
      ? { created: parsed.data.created }
      : {}),
    data: { object: parsed.data.data.object },
  };
}

export type BillingWebhookStripe = {
  retrieveSubscription(id: string): Promise<StripeSubscription>;
  retrieveCharge(id: string): Promise<StripeCharge>;
  retrieveInvoice(id: string): Promise<StripeInvoice>;
  listInvoicePayments(input: {
    paymentIntentId: string;
    startingAfter?: string;
  }): Promise<StripeList<StripeInvoicePayment>>;
};

export type BillingWebhookStore = {
  findAccountIdByStripeCustomer(
    stripeCustomerId: string,
  ): Promise<string | null>;
  upsertBillingSubscription(subscription: StoredSubscription): Promise<void>;
  recordBillingEvent(event: BillingEventRecord): Promise<void>;
};

export type StripeWebhookResult = {
  handled: boolean;
  accountId: string | null;
};

const defaultStore: BillingWebhookStore = {
  findAccountIdByStripeCustomer,
  upsertBillingSubscription,
  recordBillingEvent,
};

function idFrom(value: unknown): string | null {
  if (typeof value === "string") {
    return value.length > 0 && value.length <= 120 ? value : null;
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const id = (value as { id?: unknown }).id;
    if (typeof id === "string" && id.length > 0 && id.length <= 120) return id;
  }
  return null;
}

/**
 * Subscription ID for an invoice. Uses the `parent.subscription_details`
 * shape from API version 2025-03-31.basil and later, with a legacy fallback.
 */
export function invoiceSubscriptionId(
  invoice: Record<string, unknown>,
): string | null {
  const parent = invoice.parent;
  if (parent && typeof parent === "object" && !Array.isArray(parent)) {
    const typed = parent as {
      type?: unknown;
      subscription_details?: unknown;
    };
    if (typed.type === "subscription_details") {
      const details = typed.subscription_details;
      if (details && typeof details === "object" && !Array.isArray(details)) {
        return idFrom((details as { subscription?: unknown }).subscription);
      }
    }
    return null;
  }
  return idFrom(invoice.subscription);
}

async function resolveAccountId(
  subscription: StripeSubscription,
  store: BillingWebhookStore,
): Promise<string | null> {
  const customerId = idFrom(subscription.customer);
  if (customerId) {
    const accountId = await store
      .findAccountIdByStripeCustomer(customerId)
      .catch(() => null);
    if (accountId) return accountId;
  }
  const metadataAccount = subscription.metadata?.account_id;
  return typeof metadataAccount === "string" &&
    UUID_PATTERN.test(metadataAccount)
    ? metadataAccount
    : null;
}

function subscriptionPlan(
  subscription: StripeSubscription,
): { plan: PaidPlanId; priceId: string; interval: BillingInterval | null } | null {
  const item = subscription.items?.data?.[0];
  const priceId = item?.price?.id;
  if (typeof priceId !== "string" || !priceId) return null;
  const metadataPlan = subscription.metadata?.plan;
  const plan =
    planForPriceId(priceId) ?? (isPaidPlanId(metadataPlan) ? metadataPlan : null);
  if (!plan) return null;
  const rawInterval = item?.price?.recurring?.interval;
  const interval: BillingInterval | null =
    rawInterval === "month" || rawInterval === "year"
      ? rawInterval
      : intervalForPriceId(priceId);
  return { plan, priceId, interval };
}

function subscriptionPeriodEnd(subscription: StripeSubscription): string | null {
  let endMs: number | null = null;
  if (
    typeof subscription.current_period_end === "number" &&
    Number.isFinite(subscription.current_period_end)
  ) {
    endMs = subscription.current_period_end * 1000;
  }
  for (const item of subscription.items?.data ?? []) {
    const value = item.current_period_end;
    if (typeof value === "number" && Number.isFinite(value)) {
      endMs = endMs === null ? value * 1000 : Math.max(endMs, value * 1000);
    }
  }
  if (endMs === null || endMs <= 0) return null;
  return new Date(endMs).toISOString();
}

async function syncStripeSubscription(
  subscription: StripeSubscription,
  store: BillingWebhookStore,
): Promise<{ accountId: string | null; subscriptionId: string | null }> {
  const subscriptionId = subscription.id;
  if (typeof subscriptionId !== "string" || !subscriptionId) {
    return { accountId: null, subscriptionId: null };
  }
  const customerId = idFrom(subscription.customer);
  const status = parseSubscriptionStatus(subscription.status);
  const planInfo = subscriptionPlan(subscription);
  if (!customerId || !status || !planInfo) {
    return {
      accountId: await resolveAccountId(subscription, store),
      subscriptionId,
    };
  }
  const accountId = await resolveAccountId(subscription, store);
  if (!accountId) return { accountId: null, subscriptionId };
  try {
    await store.upsertBillingSubscription({
      stripeSubscriptionId: subscriptionId,
      accountId,
      stripeCustomerId: customerId,
      plan: planInfo.plan,
      priceId: planInfo.priceId,
      interval: planInfo.interval,
      status,
      cancelAtPeriodEnd: subscription.cancel_at_period_end === true,
      currentPeriodEnd: subscriptionPeriodEnd(subscription),
    });
  } catch (error) {
    // Unknown account (for example a metadata fallback): do not make Stripe
    // retry this event for days.
    if (error instanceof AccountStoreError && error.code === "conflict") {
      return { accountId: null, subscriptionId };
    }
    throw error;
  }
  return { accountId, subscriptionId };
}

async function syncSubscriptionById(
  stripe: BillingWebhookStripe,
  store: BillingWebhookStore,
  subscriptionId: string,
  fallbackObject?: Record<string, unknown>,
): Promise<{ accountId: string | null; subscriptionId: string | null }> {
  let subscription: StripeSubscription;
  try {
    subscription = await stripe.retrieveSubscription(subscriptionId);
  } catch (error) {
    if (
      error instanceof StripeApiError &&
      error.status === 404 &&
      fallbackObject &&
      fallbackObject.id === subscriptionId
    ) {
      subscription = fallbackObject as unknown as StripeSubscription;
    } else if (error instanceof StripeApiError && error.status === 404) {
      return { accountId: null, subscriptionId };
    } else {
      throw error;
    }
  }
  return syncStripeSubscription(subscription, store);
}

/**
 * Follow charge -> PaymentIntent -> paid InvoicePayments -> Invoice ->
 * parent.subscription_details.subscription, as Stripe documents for
 * refund/dispute/early-fraud events on API version 2025-03-31.basil or later.
 */
async function subscriptionFromPaymentIntent(
  stripe: BillingWebhookStripe,
  paymentIntentId: string,
): Promise<string | null> {
  let startingAfter: string | undefined;
  for (let page = 0; page < 5; page += 1) {
    const list = await stripe.listInvoicePayments({
      paymentIntentId,
      ...(startingAfter ? { startingAfter } : {}),
    });
    const payments = Array.isArray(list.data) ? list.data : [];
    for (const payment of payments) {
      const invoiceId = idFrom(payment.invoice);
      if (!invoiceId) continue;
      const invoice = await stripe.retrieveInvoice(invoiceId);
      if (invoice.parent?.type !== "subscription_details") continue;
      const subscriptionId = idFrom(
        invoice.parent.subscription_details?.subscription,
      );
      if (subscriptionId) return subscriptionId;
    }
    const last = payments[payments.length - 1];
    if (!list.has_more || !last?.id) break;
    startingAfter = last.id;
  }
  return null;
}

async function syncFromPaymentIntent(
  stripe: BillingWebhookStripe,
  store: BillingWebhookStore,
  paymentIntentId: string | null,
  chargeId: string | null,
): Promise<{ accountId: string | null; subscriptionId: string | null }> {
  let paymentIntent = paymentIntentId;
  if (!paymentIntent && chargeId) {
    const charge = await stripe.retrieveCharge(chargeId);
    paymentIntent = idFrom(charge.payment_intent);
  }
  if (!paymentIntent) return { accountId: null, subscriptionId: null };
  const subscriptionId = await subscriptionFromPaymentIntent(
    stripe,
    paymentIntent,
  );
  if (!subscriptionId) return { accountId: null, subscriptionId: null };
  return syncSubscriptionById(stripe, store, subscriptionId);
}

async function syncFromLegacyChargeInvoice(
  stripe: BillingWebhookStripe,
  store: BillingWebhookStore,
  invoiceId: string | null,
): Promise<{ accountId: string | null; subscriptionId: string | null }> {
  if (!invoiceId) return { accountId: null, subscriptionId: null };
  const invoice = (await stripe.retrieveInvoice(invoiceId)) as unknown as Record<
    string,
    unknown
  >;
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (!subscriptionId) return { accountId: null, subscriptionId: null };
  return syncSubscriptionById(stripe, store, subscriptionId);
}

export async function handleStripeWebhookEvent(
  event: StripeWebhookEvent,
  deps: { stripe?: BillingWebhookStripe; store?: BillingWebhookStore } = {},
): Promise<StripeWebhookResult> {
  const store = deps.store ?? defaultStore;
  const stripe = deps.stripe ?? getStripeClient();
  if (!stripe) throw new Error("Billing is not configured.");

  const object = event.data.object;
  let handled = true;
  let result: { accountId: string | null; subscriptionId: string | null } = {
    accountId: null,
    subscriptionId: null,
  };

  if (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded"
  ) {
    const subscriptionId = idFrom(object.subscription);
    if (
      object.mode === "subscription" &&
      subscriptionId &&
      object.payment_status !== "unpaid"
    ) {
      result = await syncSubscriptionById(stripe, store, subscriptionId);
    }
  } else if (event.type === "checkout.session.async_payment_failed") {
    // Nothing to grant yet. The event log keeps the failed payment for review.
  } else if (SUBSCRIPTION_EVENT_TYPES.has(event.type)) {
    const subscriptionId =
      typeof object.id === "string" && object.id.startsWith("sub_")
        ? object.id
        : null;
    if (subscriptionId) {
      result = await syncSubscriptionById(
        stripe,
        store,
        subscriptionId,
        object,
      );
    }
  } else if (INVOICE_EVENT_TYPES.has(event.type)) {
    const subscriptionId = invoiceSubscriptionId(object);
    if (subscriptionId) {
      result = await syncSubscriptionById(stripe, store, subscriptionId);
    }
  } else if (event.type === "charge.refunded") {
    const paymentIntent = idFrom(object.payment_intent);
    if (paymentIntent) {
      result = await syncFromPaymentIntent(stripe, store, paymentIntent, null);
    } else {
      const legacyInvoice =
        typeof object.invoice === "string" ? object.invoice : null;
      result = await syncFromLegacyChargeInvoice(stripe, store, legacyInvoice);
    }
  } else if (
    event.type === "charge.dispute.created" ||
    event.type === "radar.early_fraud_warning.created"
  ) {
    result = await syncFromPaymentIntent(
      stripe,
      store,
      idFrom(object.payment_intent),
      idFrom(object.charge),
    );
  } else {
    handled = false;
  }

  if (handled) {
    try {
      await store.recordBillingEvent({
        id: event.id,
        type: event.type,
        accountId: result.accountId,
        stripeSubscriptionId: result.subscriptionId,
      });
    } catch {
      // The billing change is already applied. Do not make Stripe retry it
      // because the audit row failed.
    }
  }

  return { handled, accountId: result.accountId };
}
