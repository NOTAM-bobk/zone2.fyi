import {
  AccountStoreError,
  accountStoreRest,
  isAccountStoreConfigured,
} from "@/lib/account/supabase";
import {
  isPaidPlanId,
  type BillingInterval,
  type PaidPlanId,
} from "@/lib/billing/catalog";
import {
  parseSubscriptionStatus,
  type SubscriptionStatus,
} from "@/lib/billing/entitlements";

/**
 * Server-only billing storage over Supabase PostgREST.
 *
 * Tables: mytempo_billing_customers, mytempo_billing_subscriptions, and
 * mytempo_billing_events. RLS is on with no public policies; only the service
 * role key reads or writes them. Stripe stays the source of truth for money,
 * invoices, and cards.
 */

export type BillingCustomer = {
  accountId: string;
  stripeCustomerId: string;
};

export type StoredSubscription = {
  stripeSubscriptionId: string;
  accountId: string;
  stripeCustomerId: string;
  plan: PaidPlanId;
  priceId: string;
  interval: BillingInterval | null;
  status: SubscriptionStatus;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
};

export type BillingEventRecord = {
  id: string;
  type: string;
  accountId: string | null;
  stripeSubscriptionId: string | null;
};

const CUSTOMER_COLUMNS = "account_id,stripe_customer_id";
const SUBSCRIPTION_COLUMNS =
  "stripe_subscription_id,account_id,stripe_customer_id,plan,price_id,billing_interval,status,cancel_at_period_end,current_period_end";

type CustomerRow = {
  account_id?: unknown;
  stripe_customer_id?: unknown;
};

type SubscriptionRow = {
  stripe_subscription_id?: unknown;
  account_id?: unknown;
  stripe_customer_id?: unknown;
  plan?: unknown;
  price_id?: unknown;
  billing_interval?: unknown;
  status?: unknown;
  cancel_at_period_end?: unknown;
  current_period_end?: unknown;
};

function asText(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.slice(0, maxLength) : "";
}

function asIsoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function isBillingStoreConfigured(): boolean {
  return isAccountStoreConfigured();
}

function toCustomer(row: CustomerRow | null | undefined): BillingCustomer | null {
  if (!row) return null;
  const accountId = asText(row.account_id, 64);
  const stripeCustomerId = asText(row.stripe_customer_id, 120);
  if (!accountId || !stripeCustomerId) return null;
  return { accountId, stripeCustomerId };
}

function toStoredSubscription(
  row: SubscriptionRow | null | undefined,
): StoredSubscription | null {
  if (!row) return null;
  const stripeSubscriptionId = asText(row.stripe_subscription_id, 120);
  const accountId = asText(row.account_id, 64);
  const stripeCustomerId = asText(row.stripe_customer_id, 120);
  const priceId = asText(row.price_id, 120);
  const plan = row.plan;
  const status = parseSubscriptionStatus(row.status);
  if (
    !stripeSubscriptionId ||
    !accountId ||
    !stripeCustomerId ||
    !priceId ||
    !isPaidPlanId(plan) ||
    !status
  ) {
    return null;
  }
  const interval =
    row.billing_interval === "month" || row.billing_interval === "year"
      ? row.billing_interval
      : null;
  return {
    stripeSubscriptionId,
    accountId,
    stripeCustomerId,
    plan,
    priceId,
    interval,
    status,
    cancelAtPeriodEnd: row.cancel_at_period_end === true,
    currentPeriodEnd: asIsoDate(row.current_period_end),
  };
}

/** Stripe customer linked to an account, or null when none exists yet. */
export async function getBillingCustomer(
  accountId: string,
): Promise<BillingCustomer | null> {
  const rows = await accountStoreRest<CustomerRow[]>(
    "mytempo_billing_customers",
    {
      query: {
        select: CUSTOMER_COLUMNS,
        account_id: `eq.${accountId}`,
        limit: "1",
      },
    },
  );
  return toCustomer(Array.isArray(rows) ? rows[0] : null);
}

/**
 * Save the Stripe customer for an account unless one is already stored, then
 * return the stored row. A concurrent request can never replace the link.
 */
export async function getOrSaveBillingCustomer(
  accountId: string,
  stripeCustomerId: string,
): Promise<BillingCustomer> {
  await accountStoreRest<null>("mytempo_billing_customers", {
    method: "POST",
    query: { on_conflict: "account_id" },
    prefer: "resolution=ignore-duplicates,return=minimal",
    body: {
      account_id: accountId,
      stripe_customer_id: stripeCustomerId,
    },
  });
  const stored = await getBillingCustomer(accountId);
  if (!stored) {
    throw new AccountStoreError(
      502,
      "account_store_error",
      "Account storage did not save the billing profile. Try again.",
    );
  }
  return stored;
}

/** Account linked to a Stripe customer ID, or null for unknown customers. */
export async function findAccountIdByStripeCustomer(
  stripeCustomerId: string,
): Promise<string | null> {
  const rows = await accountStoreRest<CustomerRow[]>(
    "mytempo_billing_customers",
    {
      query: {
        select: CUSTOMER_COLUMNS,
        stripe_customer_id: `eq.${stripeCustomerId}`,
        limit: "1",
      },
    },
  );
  return toCustomer(Array.isArray(rows) ? rows[0] : null)?.accountId ?? null;
}

/** Recent stored subscriptions for an account, newest first. */
export async function listBillingSubscriptions(
  accountId: string,
): Promise<StoredSubscription[]> {
  const rows = await accountStoreRest<SubscriptionRow[]>(
    "mytempo_billing_subscriptions",
    {
      query: {
        select: SUBSCRIPTION_COLUMNS,
        account_id: `eq.${accountId}`,
        order: "updated_at.desc",
        limit: "20",
      },
    },
  );
  const result: StoredSubscription[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const subscription = toStoredSubscription(row);
    if (subscription) result.push(subscription);
  }
  return result;
}

/** Insert or update one subscription from Stripe's current state. */
export async function upsertBillingSubscription(
  subscription: StoredSubscription,
): Promise<void> {
  await accountStoreRest<null>("mytempo_billing_subscriptions", {
    method: "POST",
    query: { on_conflict: "stripe_subscription_id" },
    prefer: "resolution=merge-duplicates,return=minimal",
    body: {
      stripe_subscription_id: subscription.stripeSubscriptionId,
      account_id: subscription.accountId,
      stripe_customer_id: subscription.stripeCustomerId,
      plan: subscription.plan,
      price_id: subscription.priceId,
      billing_interval: subscription.interval,
      status: subscription.status,
      cancel_at_period_end: subscription.cancelAtPeriodEnd,
      current_period_end: subscription.currentPeriodEnd,
      updated_at: new Date().toISOString(),
    },
  });
}

/**
 * Keep a short audit row for a handled Stripe event. Duplicate deliveries are
 * ignored. Callers treat a failure here as non-fatal so Stripe does not retry
 * an event that was already applied.
 */
export async function recordBillingEvent(
  event: BillingEventRecord,
): Promise<void> {
  await accountStoreRest<null>("mytempo_billing_events", {
    method: "POST",
    query: { on_conflict: "id" },
    prefer: "resolution=ignore-duplicates,return=minimal",
    body: {
      id: event.id,
      type: event.type,
      account_id: event.accountId,
      stripe_subscription_id: event.stripeSubscriptionId,
    },
  });
}
