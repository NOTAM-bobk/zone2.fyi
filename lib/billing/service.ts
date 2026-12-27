import type { AccountInfo } from "@/lib/account/rules";
import { AccountStoreError } from "@/lib/account/supabase";
import {
  PLAN_INFO,
  planOfferById,
  type BillingInterval,
  type PlanOfferId,
} from "@/lib/billing/catalog";
import {
  configuredOffers,
  isStripeConfigured,
  stripePortalConfigurationId,
  stripePriceId,
} from "@/lib/billing/config";
import { BillingError } from "@/lib/billing/errors";
import {
  emptyBillingView,
  entitlementsFromSubscriptions,
  subscriptionGrantsAccess,
  type BillingInvoiceView,
  type BillingView,
  type PlanOfferView,
  type SubscriptionView,
} from "@/lib/billing/entitlements";
import {
  getStripeClient,
  StripeApiError,
  type StripeClient,
  type StripeInvoice,
} from "@/lib/billing/stripe";
import {
  getBillingCustomer,
  getOrSaveBillingCustomer,
  isBillingStoreConfigured,
  listBillingSubscriptions,
  type StoredSubscription,
} from "@/lib/billing/store";

const CHECKOUT_HOSTS = ["checkout.stripe.com"] as const;
const PORTAL_HOSTS = ["billing.stripe.com"] as const;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type { BillingInvoiceView };

function firstHeaderValue(value: string | null): string | null {
  return value?.split(",")[0]?.trim() || null;
}

/**
 * Public origin for Stripe return links. Prefers the forwarded host so preview
 * deployments return to themselves; falls back to the request URL.
 */
export function requestOrigin(request: Request): string {
  const fallback = new URL(request.url);
  const host =
    firstHeaderValue(request.headers.get("x-forwarded-host")) ??
    firstHeaderValue(request.headers.get("host"));
  const protoHeader = firstHeaderValue(
    request.headers.get("x-forwarded-proto"),
  );
  const proto = (protoHeader ?? fallback.protocol.replace(":", "")).toLowerCase();
  const safeProto =
    proto === "https" || proto === "http"
      ? proto
      : fallback.protocol.replace(":", "");
  const safeHost =
    host && /^[A-Za-z0-9.:\[\]-]{1,255}$/.test(host) ? host : fallback.host;
  try {
    return new URL(`${safeProto}://${safeHost}`).origin;
  } catch {
    return fallback.origin;
  }
}

function randomLetters(count: number): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  const bytes = new Uint8Array(count);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const byte of bytes) out += alphabet.charAt(byte % alphabet.length);
  return out;
}

function isHostedStripeUrl(raw: string, hosts: readonly string[]): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && hosts.includes(url.hostname);
  } catch {
    return false;
  }
}

/** Only https URLs on Stripe's own domains may be linked from Settings. */
function safeStripeInvoiceUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    if (url.hostname !== "stripe.com" && !url.hostname.endsWith(".stripe.com")) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

function toSubscriptionView(subscription: StoredSubscription): SubscriptionView {
  return {
    plan: subscription.plan,
    status: subscription.status,
    interval: subscription.interval,
    currentPeriodEnd: subscription.currentPeriodEnd,
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    active: subscriptionGrantsAccess(subscription.status),
    paymentIssue: subscription.status === "past_due",
  };
}

function offerViews(stripeReady: boolean): PlanOfferView[] {
  if (!stripeReady) return [];
  return configuredOffers().map(({ offer }) => {
    const info = PLAN_INFO[offer.plan];
    return {
      id: offer.id,
      plan: offer.plan,
      name: info.name,
      summary: info.summary,
      features: info.features,
      interval: offer.interval,
      amount: offer.amount,
      currency: offer.currency,
    };
  });
}

/**
 * Plan, subscriptions, and available offers for Settings. Storage or Stripe
 * problems turn into `storeReady: false` or `stripeReady: false` instead of an
 * error, so Settings still opens.
 */
export async function loadBillingView(accountId: string): Promise<BillingView> {
  const stripeReady = isStripeConfigured();
  const offers = offerViews(stripeReady);
  if (!isBillingStoreConfigured()) {
    return emptyBillingView({ stripeReady, storeReady: false, offers: [] });
  }
  try {
    const customer = await getBillingCustomer(accountId);
    const subscriptions = customer
      ? (await listBillingSubscriptions(accountId)).map(toSubscriptionView)
      : [];
    return {
      stripeReady,
      storeReady: true,
      hasCustomer: Boolean(customer),
      subscriptions,
      entitlements: entitlementsFromSubscriptions(subscriptions),
      offers,
    };
  } catch (error) {
    if (error instanceof AccountStoreError) {
      return emptyBillingView({ stripeReady, storeReady: false, offers: [] });
    }
    throw error;
  }
}

async function ensureStripeCustomer(
  account: AccountInfo,
  stripe: StripeClient,
): Promise<string> {
  const existing = await getBillingCustomer(account.id);
  if (existing) return existing.stripeCustomerId;
  const created = await stripe.createCustomer({
    email: account.email,
    accountId: account.id,
    publicId: account.publicId,
    idempotencyKey: `zone2-customer-${account.id}`,
  });
  if (typeof created.id !== "string" || !created.id.startsWith("cus_")) {
    throw new BillingError(
      502,
      "billing_error",
      "Could not start billing. Try again.",
    );
  }
  // If a parallel request saved a customer first, the stored link wins.
  const saved = await getOrSaveBillingCustomer(account.id, created.id);
  return saved.stripeCustomerId;
}

function stripeFailure(
  error: StripeApiError,
  action: "checkout" | "portal" | "invoices" | "cancel",
): BillingError {
  if (error.status === 401 || error.status === 403) {
    return new BillingError(
      503,
      "billing_not_configured",
      "Billing is not set up correctly on this deployment.",
    );
  }
  if (action === "portal" && /configuration|portal/i.test(error.message)) {
    return new BillingError(
      503,
      "billing_portal_not_ready",
      "Billing management is not switched on yet. Try again later.",
    );
  }
  if (action === "cancel") {
    return new BillingError(
      502,
      "billing_cancel_failed",
      "Could not cancel your subscription. Manage billing and try again before deleting your account.",
    );
  }
  return new BillingError(
    502,
    "billing_error",
    "The billing service did not answer. Try again in a moment.",
  );
}

function mapBillingFailure(
  error: unknown,
  action: "checkout" | "portal" | "invoices",
): unknown {
  if (error instanceof BillingError) return error;
  if (error instanceof StripeApiError) return stripeFailure(error, action);
  if (error instanceof AccountStoreError) {
    return new BillingError(
      503,
      "billing_unavailable",
      "Billing is not available right now. Try again.",
    );
  }
  return error;
}

/**
 * Create a Stripe Checkout Session (mode=subscription) for one catalog offer.
 * Payment methods stay dynamic: no `payment_method_types` is sent, so Stripe
 * picks the eligible methods from the Dashboard settings.
 */
export async function startCheckout(input: {
  account: AccountInfo;
  offerId: PlanOfferId;
  origin: string;
}): Promise<{ url: string }> {
  const offer = planOfferById(input.offerId);
  const stripe = getStripeClient();
  const priceId = offer ? stripePriceId(offer.id) : null;
  if (!offer || !stripe || !priceId) {
    throw new BillingError(
      503,
      "billing_not_configured",
      "Paid plans are not set up on this deployment yet.",
    );
  }
  try {
    const customerId = await ensureStripeCustomer(input.account, stripe);
    const session = await stripe.createCheckoutSession({
      mode: "subscription",
      customer: customerId,
      client_reference_id: input.account.id,
      line_items: [{ price: priceId, quantity: 1 }],
      allow_promotion_codes: true,
      success_url: `${input.origin}/settings?billing=success#billing`,
      cancel_url: `${input.origin}/settings?billing=cancel#billing`,
      metadata: { account_id: input.account.id, plan: offer.plan },
      subscription_data: {
        metadata: { account_id: input.account.id, plan: offer.plan },
      },
      // Tags the session in the Stripe Dashboard; suffix is 8 random letters.
      integration_identifier: `zone2_checkout_${offer.id}_${randomLetters(8)}`,
    });
    const url = typeof session.url === "string" ? session.url : "";
    if (!isHostedStripeUrl(url, CHECKOUT_HOSTS)) {
      throw new BillingError(
        502,
        "billing_error",
        "Could not start checkout. Try again.",
      );
    }
    return { url };
  } catch (error) {
    throw mapBillingFailure(error, "checkout");
  }
}

/** Open the Stripe Customer Portal to change plan, update a card, or cancel. */
export async function startPortal(input: {
  account: AccountInfo;
  origin: string;
}): Promise<{ url: string }> {
  const stripe = getStripeClient();
  if (!stripe) {
    throw new BillingError(
      503,
      "billing_not_configured",
      "Billing is not set up on this deployment yet.",
    );
  }
  try {
    const customer = await getBillingCustomer(input.account.id);
    if (!customer) {
      throw new BillingError(
        409,
        "no_billing_account",
        "There is no billing profile to manage yet.",
      );
    }
    const configuration = stripePortalConfigurationId();
    const session = await stripe.createPortalSession({
      customer: customer.stripeCustomerId,
      return_url: `${input.origin}/settings?billing=portal#billing`,
      ...(configuration ? { configuration } : {}),
    });
    const url = typeof session.url === "string" ? session.url : "";
    if (!isHostedStripeUrl(url, PORTAL_HOSTS)) {
      throw new BillingError(
        502,
        "billing_error",
        "Could not open billing management. Try again.",
      );
    }
    return { url };
  } catch (error) {
    throw mapBillingFailure(error, "portal");
  }
}

function toInvoiceView(invoice: StripeInvoice): BillingInvoiceView | null {
  if (typeof invoice.id !== "string" || !invoice.id) return null;
  const currency =
    typeof invoice.currency === "string" && /^[a-z]{3}$/i.test(invoice.currency)
      ? invoice.currency.toLowerCase()
      : "usd";
  const status =
    typeof invoice.status === "string" && invoice.status
      ? invoice.status
      : invoice.paid === true
        ? "paid"
        : "unknown";
  const createdMs =
    typeof invoice.created === "number" && Number.isFinite(invoice.created)
      ? invoice.created * 1000
      : Date.now();
  const total =
    typeof invoice.total === "number" && Number.isFinite(invoice.total)
      ? Math.max(0, Math.trunc(invoice.total))
      : 0;
  const amountPaid =
    typeof invoice.amount_paid === "number" && Number.isFinite(invoice.amount_paid)
      ? Math.max(0, Math.trunc(invoice.amount_paid))
      : 0;
  return {
    id: invoice.id,
    number:
      typeof invoice.number === "string" && invoice.number
        ? invoice.number
        : null,
    status,
    paid: invoice.paid === true || status === "paid",
    currency,
    total,
    amountPaid,
    createdAt: new Date(createdMs).toISOString(),
    hostedUrl: safeStripeInvoiceUrl(invoice.hosted_invoice_url),
    pdfUrl: safeStripeInvoiceUrl(invoice.invoice_pdf),
  };
}

/** Recent Stripe invoices for the account's customer, newest first. */
export async function listInvoicesForAccount(
  accountId: string,
): Promise<{ available: boolean; invoices: BillingInvoiceView[] }> {
  const stripe = getStripeClient();
  if (!stripe) return { available: false, invoices: [] };
  try {
    const customer = await getBillingCustomer(accountId);
    if (!customer) return { available: true, invoices: [] };
    const list = await stripe.listInvoices(customer.stripeCustomerId, 12);
    const invoices: BillingInvoiceView[] = [];
    for (const invoice of Array.isArray(list.data) ? list.data : []) {
      const view = toInvoiceView(invoice);
      if (view) invoices.push(view);
    }
    return { available: true, invoices };
  } catch (error) {
    throw mapBillingFailure(error, "invoices");
  }
}

/**
 * Cancel every live subscription linked to an account before the account is
 * deleted, so the athlete is not charged after their data is gone. Stripe
 * customers and invoices stay for the operator's records.
 */
export async function cancelSubscriptionsForAccountDeletion(
  accountId: string,
): Promise<void> {
  const stripe = getStripeClient();
  if (!stripe || !isBillingStoreConfigured()) return;
  if (!UUID_PATTERN.test(accountId)) return;

  let customer: Awaited<ReturnType<typeof getBillingCustomer>>;
  try {
    customer = await getBillingCustomer(accountId);
  } catch (error) {
    if (
      error instanceof AccountStoreError &&
      (error.code === "account_store_not_ready" ||
        error.code === "account_store_not_configured")
    ) {
      return;
    }
    throw error;
  }
  if (!customer) return;

  let subscriptions: StoredSubscription[];
  try {
    subscriptions = await listBillingSubscriptions(accountId);
  } catch (error) {
    if (
      error instanceof AccountStoreError &&
      (error.code === "account_store_not_ready" ||
        error.code === "account_store_not_configured")
    ) {
      return;
    }
    throw error;
  }

  for (const subscription of subscriptions) {
    if (
      subscription.status === "canceled" ||
      subscription.status === "incomplete_expired"
    ) {
      continue;
    }
    try {
      await stripe.cancelSubscription(subscription.stripeSubscriptionId);
    } catch (error) {
      if (error instanceof StripeApiError && error.status === 404) continue;
      if (error instanceof StripeApiError) throw stripeFailure(error, "cancel");
      throw error;
    }
  }
}

/** Interval stored for a plan price, exported for tests. */
export type { BillingInterval };
