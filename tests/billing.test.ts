import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountStoreError } from "@/lib/account/supabase";
import {
  configuredOffers,
  intervalForPriceId,
  isStripeConfigured,
  planForPriceId,
  stripePriceId,
  stripeSecretKey,
  stripeWebhookSecret,
} from "@/lib/billing/config";
import {
  entitlementsFromSubscriptions,
  hasEntitlement,
  parseSubscriptionStatus,
  subscriptionGrantsAccess,
} from "@/lib/billing/entitlements";
import {
  computeStripeSignature,
  parseStripeSignatureHeader,
  verifyStripeSignature,
} from "@/lib/billing/signature";
import { encodeStripeForm, StripeClient, StripeApiError } from "@/lib/billing/stripe";
import type { BillingEventRecord, StoredSubscription } from "@/lib/billing/store";
import {
  handleStripeWebhookEvent,
  invoiceSubscriptionId,
  parseStripeWebhookEvent,
  type BillingWebhookStore,
  type BillingWebhookStripe,
  type StripeWebhookEvent,
} from "@/lib/billing/webhooks";

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const SECRET = "whsec_test_secret_1234567890";
const NOW = 1_800_000_000;

function subscription(overrides: Record<string, unknown> = {}) {
  return {
    id: "sub_123",
    customer: "cus_known",
    status: "active",
    cancel_at_period_end: false,
    metadata: { account_id: ACCOUNT_ID, plan: "plus" },
    items: {
      data: [
        {
          current_period_end: NOW,
          price: { id: "price_plus_month", recurring: { interval: "month" } },
        },
      ],
    },
    ...overrides,
  };
}

function event(
  type: string,
  object: Record<string, unknown>,
  id = "evt_test_1",
): StripeWebhookEvent {
  return { id, type, data: { object } };
}

function makeStore(overrides: Partial<BillingWebhookStore> = {}) {
  const upserts: StoredSubscription[] = [];
  const events: BillingEventRecord[] = [];
  const store: BillingWebhookStore = {
    findAccountIdByStripeCustomer: async (customerId) =>
      customerId === "cus_known" || customerId === "cus_stored"
        ? ACCOUNT_ID
        : null,
    upsertBillingSubscription: async (row) => {
      upserts.push(row);
    },
    recordBillingEvent: async (row) => {
      events.push(row);
    },
    ...overrides,
  };
  return { store, upserts, events };
}

function makeStripe(overrides: Partial<BillingWebhookStripe> = {}): BillingWebhookStripe {
  return {
    retrieveSubscription: async (id) =>
      subscription({ id }) as unknown as Awaited<
        ReturnType<BillingWebhookStripe["retrieveSubscription"]>
      >,
    retrieveCharge: async (id) => ({ id, payment_intent: "pi_123" }),
    retrieveInvoice: async (id) => ({
      id,
      parent: {
        type: "subscription_details",
        subscription_details: { subscription: "sub_123" },
      },
    }),
    listInvoicePayments: async () => ({
      data: [{ id: "inpay_1", invoice: "in_123", status: "paid" }],
      has_more: false,
    }),
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubEnv("STRIPE_PRICE_PLUS_MONTHLY", "price_plus_month");
  vi.stubEnv("STRIPE_PRICE_PLUS_YEARLY", "price_plus_year");
  vi.stubEnv("STRIPE_PRICE_CLUBS_MONTHLY", "price_clubs_month");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("billing config", () => {
  it("accepts a valid secret key and rejects malformed or missing values", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "rk_test_1234567890abcdef");
    expect(stripeSecretKey()).toBe("rk_test_1234567890abcdef");
    expect(isStripeConfigured()).toBe(true);

    vi.stubEnv("STRIPE_SECRET_KEY", "pk_test_1234567890");
    expect(stripeSecretKey()).toBeNull();
    expect(isStripeConfigured()).toBe(false);
  });

  it("reads webhook secrets only with the whsec_ prefix", () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
    expect(stripeWebhookSecret()).toBe(SECRET);
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "not-a-secret");
    expect(stripeWebhookSecret()).toBeNull();
  });

  it("maps configured price IDs to offers and plans", () => {
    expect(stripePriceId("plus_monthly")).toBe("price_plus_month");
    expect(planForPriceId("price_plus_year")).toBe("plus");
    expect(planForPriceId("price_clubs_month")).toBe("clubs");
    expect(intervalForPriceId("price_plus_year")).toBe("year");
    expect(planForPriceId("price_unknown")).toBeNull();
    expect(configuredOffers().map((item) => item.offer.id)).toEqual([
      "plus_monthly",
      "plus_yearly",
      "clubs_monthly",
    ]);

    vi.stubEnv("STRIPE_PRICE_CLUBS_MONTHLY", "");
    expect(stripePriceId("clubs_monthly")).toBeNull();
    expect(configuredOffers().map((item) => item.offer.id)).toEqual([
      "plus_monthly",
      "plus_yearly",
    ]);
  });
});

describe("billing entitlements", () => {
  it("grants access for active, trialing, and past_due only", () => {
    expect(subscriptionGrantsAccess("active")).toBe(true);
    expect(subscriptionGrantsAccess("trialing")).toBe(true);
    expect(subscriptionGrantsAccess("past_due")).toBe(true);
    expect(subscriptionGrantsAccess("unpaid")).toBe(false);
    expect(subscriptionGrantsAccess("canceled")).toBe(false);
    expect(subscriptionGrantsAccess("paused")).toBe(false);
    expect(subscriptionGrantsAccess("incomplete")).toBe(false);
    expect(subscriptionGrantsAccess("incomplete_expired")).toBe(false);
  });

  it("derives plan entitlements from active subscriptions", () => {
    const entitlements = entitlementsFromSubscriptions([
      { plan: "plus", status: "active" },
      { plan: "clubs", status: "canceled" },
    ]);
    expect(entitlements).toEqual({ plus: true, clubs: false });
    expect(hasEntitlement(entitlements, "plus")).toBe(true);
    expect(hasEntitlement(entitlements, "clubs")).toBe(false);

    expect(
      entitlementsFromSubscriptions([
        { plan: "plus", status: "past_due" },
        { plan: "clubs", status: "trialing" },
      ]),
    ).toEqual({ plus: true, clubs: true });
    expect(parseSubscriptionStatus("bogus")).toBeNull();
    expect(parseSubscriptionStatus("active")).toBe("active");
  });
});

describe("Stripe signature verification", () => {
  it("accepts a valid signature and rejects a tampered payload", async () => {
    const payload = JSON.stringify({ id: "evt_1", type: "invoice.paid" });
    const signature = await computeStripeSignature(payload, NOW, SECRET);
    const header = `t=${NOW},v1=${signature}`;
    expect(parseStripeSignatureHeader(header)).toEqual({
      timestamp: NOW,
      signatures: [signature],
    });

    await expect(
      verifyStripeSignature({
        payload,
        header,
        secret: SECRET,
        nowSeconds: NOW + 10,
      }),
    ).resolves.toEqual({ ok: true, timestamp: NOW });

    await expect(
      verifyStripeSignature({
        payload: `${payload} `,
        header,
        secret: SECRET,
        nowSeconds: NOW + 10,
      }),
    ).resolves.toEqual({ ok: false, reason: "mismatch" });
  });

  it("rejects old timestamps and malformed headers", async () => {
    const payload = "{}";
    const signature = await computeStripeSignature(payload, NOW, SECRET);
    await expect(
      verifyStripeSignature({
        payload,
        header: `t=${NOW},v1=${signature}`,
        secret: SECRET,
        nowSeconds: NOW + 301,
      }),
    ).resolves.toEqual({ ok: false, reason: "expired" });

    await expect(
      verifyStripeSignature({
        payload,
        header: "v1=abc",
        secret: SECRET,
        nowSeconds: NOW,
      }),
    ).resolves.toEqual({ ok: false, reason: "malformed" });

    await expect(
      verifyStripeSignature({
        payload,
        header: null,
        secret: SECRET,
        nowSeconds: NOW,
      }),
    ).resolves.toEqual({ ok: false, reason: "malformed" });
  });

  it("accepts one matching v1 signature among several", async () => {
    const payload = '{"ok":true}';
    const good = await computeStripeSignature(payload, NOW, SECRET);
    const header = `t=${NOW},v1=${"0".repeat(64)},v1=${good}`;
    await expect(
      verifyStripeSignature({
        payload,
        header,
        secret: SECRET,
        nowSeconds: NOW,
      }),
    ).resolves.toEqual({ ok: true, timestamp: NOW });
  });
});

describe("Stripe form encoding", () => {
  it("flattens nested objects and arrays for line items and metadata", () => {
    expect(
      encodeStripeForm({
        mode: "subscription",
        allow_promotion_codes: true,
        line_items: [{ price: "price_1", quantity: 1 }],
        metadata: { account_id: "abc", note: undefined },
        empty: null,
      }),
    ).toBe(
      "mode=subscription&allow_promotion_codes=true&line_items%5B0%5D%5Bprice%5D=price_1&line_items%5B0%5D%5Bquantity%5D=1&metadata%5Baccount_id%5D=abc",
    );
  });
});

describe("Stripe client", () => {
  it("sends the API version and key to Stripe and maps API errors", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = new StripeClient("rk_test_key_1234567890", (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      calls.push({ url: String(input), init: init ?? {} });
      if (String(input).includes("/customers")) {
        return new Response(
          JSON.stringify({
            error: { code: "parameter_invalid", message: "Bad email." },
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ id: "cus_123", url: "https://x" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch);

    await expect(
      client.createCustomer({
        email: "bad",
        accountId: ACCOUNT_ID,
        publicId: "Z2-ABCDEFGH",
      }),
    ).rejects.toMatchObject<Partial<StripeApiError>>({
      status: 400,
      code: "parameter_invalid",
    });
    expect(calls[0]?.url).toBe("https://api.stripe.com/v1/customers");
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers["Stripe-Version"]).toBe("2026-12-16.endive");
    expect(headers.Authorization).toBe("Bearer rk_test_key_1234567890");

    const sub = await client.retrieveSubscription("sub_123");
    expect(sub.id).toBe("cus_123");
    expect(calls[1]?.url).toBe("https://api.stripe.com/v1/subscriptions/sub_123");
  });

  it("rejects path-like IDs before building a request URL", async () => {
    const client = new StripeClient("rk_test_key_1234567890", (async () =>
      new Response("{}", { status: 200 })) as typeof fetch);
    await expect(client.retrieveSubscription("../charges")).rejects.toMatchObject(
      { code: "invalid_request" },
    );
  });
});

describe("invoice subscription resolution", () => {
  it("reads the basil+ parent shape and the legacy subscription field", () => {
    expect(
      invoiceSubscriptionId({
        parent: {
          type: "subscription_details",
          subscription_details: { subscription: "sub_123" },
        },
      }),
    ).toBe("sub_123");
    expect(
      invoiceSubscriptionId({
        parent: { type: "quote_details" },
        subscription: "sub_old",
      }),
    ).toBeNull();
    expect(invoiceSubscriptionId({ subscription: "sub_legacy" })).toBe(
      "sub_legacy",
    );
    expect(invoiceSubscriptionId({})).toBeNull();
  });

  it("parses Stripe event envelopes and rejects malformed ones", () => {
    expect(
      parseStripeWebhookEvent({
        id: "evt_1",
        type: "invoice.paid",
        data: { object: { id: "in_1" } },
      })?.type,
    ).toBe("invoice.paid");
    expect(parseStripeWebhookEvent({ id: "nope", type: "x", data: {} })).toBeNull();
  });
});

describe("Stripe webhook handling", () => {
  it("syncs a subscription from Stripe on customer.subscription.updated", async () => {
    const { store, upserts, events } = makeStore();
    const result = await handleStripeWebhookEvent(
      event("customer.subscription.updated", {
        id: "sub_123",
        object: "subscription",
      }),
      { stripe: makeStripe(), store },
    );
    expect(result).toEqual({ handled: true, accountId: ACCOUNT_ID });
    expect(upserts).toEqual([
      {
        stripeSubscriptionId: "sub_123",
        accountId: ACCOUNT_ID,
        stripeCustomerId: "cus_known",
        plan: "plus",
        priceId: "price_plus_month",
        interval: "month",
        status: "active",
        cancelAtPeriodEnd: false,
        currentPeriodEnd: new Date(NOW * 1000).toISOString(),
      },
    ]);
    expect(events).toEqual([
      {
        id: "evt_test_1",
        type: "customer.subscription.updated",
        accountId: ACCOUNT_ID,
        stripeSubscriptionId: "sub_123",
      },
    ]);
  });

  it("surfaces a canceled subscription without granting access", async () => {
    const { store, upserts } = makeStore();
    await handleStripeWebhookEvent(
      event("customer.subscription.deleted", {
        id: "sub_123",
        object: "subscription",
      }),
      {
        stripe: makeStripe({
          retrieveSubscription: async (id) =>
            subscription({
              id,
              status: "canceled",
              cancel_at_period_end: false,
            }) as unknown as Awaited<
              ReturnType<BillingWebhookStripe["retrieveSubscription"]>
            >,
        }),
        store,
      },
    );
    expect(upserts[0]?.status).toBe("canceled");
    expect(entitlementsFromSubscriptions(upserts).plus).toBe(false);
  });

  it("does not grant access for an unpaid checkout session", async () => {
    const { store, upserts, events } = makeStore();
    const calls: string[] = [];
    await handleStripeWebhookEvent(
      event("checkout.session.completed", {
        id: "cs_1",
        mode: "subscription",
        payment_status: "unpaid",
        subscription: "sub_123",
      }),
      {
        stripe: makeStripe({
          retrieveSubscription: async (id) => {
            calls.push(id);
            throw new Error("should not be called");
          },
        }),
        store,
      },
    );
    expect(calls).toEqual([]);
    expect(upserts).toEqual([]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ accountId: null, stripeSubscriptionId: null });
  });

  it("syncs after a paid checkout session", async () => {
    const { store, upserts } = makeStore();
    await handleStripeWebhookEvent(
      event("checkout.session.completed", {
        id: "cs_1",
        mode: "subscription",
        payment_status: "paid",
        subscription: "sub_123",
      }),
      { stripe: makeStripe(), store },
    );
    expect(upserts).toHaveLength(1);
  });

  it("refreshes the subscription for invoice.paid and skips one-off invoices", async () => {
    const { store, upserts, events } = makeStore();
    await handleStripeWebhookEvent(
      event(
        "invoice.paid",
        {
          id: "in_123",
          parent: {
            type: "subscription_details",
            subscription_details: { subscription: "sub_123" },
          },
        },
        "evt_invoice_1",
      ),
      { stripe: makeStripe(), store },
    );
    expect(upserts).toHaveLength(1);

    await handleStripeWebhookEvent(
      event(
        "invoice.paid",
        { id: "in_oneoff", parent: { type: "quote_details" } },
        "evt_invoice_2",
      ),
      { stripe: makeStripe(), store },
    );
    expect(upserts).toHaveLength(1);
    expect(events[1]).toMatchObject({
      id: "evt_invoice_2",
      accountId: null,
      stripeSubscriptionId: null,
    });
  });

  it("resolves charge.refunded through InvoicePayments and the invoice", async () => {
    const { store, upserts } = makeStore();
    const listCalls: string[] = [];
    await handleStripeWebhookEvent(
      event("charge.refunded", {
        id: "ch_1",
        payment_intent: "pi_123",
      }),
      {
        stripe: makeStripe({
          listInvoicePayments: async ({ paymentIntentId }) => {
            listCalls.push(paymentIntentId);
            return {
              data: [{ id: "inpay_1", invoice: "in_123", status: "paid" }],
              has_more: false,
            };
          },
        }),
        store,
      },
    );
    expect(listCalls).toEqual(["pi_123"]);
    expect(upserts).toHaveLength(1);
  });

  it("resolves a dispute without a PaymentIntent by reading the charge", async () => {
    const { store, upserts } = makeStore();
    const charges: string[] = [];
    await handleStripeWebhookEvent(
      event("charge.dispute.created", {
        id: "dp_1",
        charge: "ch_1",
        payment_intent: null,
      }),
      {
        stripe: makeStripe({
          retrieveCharge: async (id) => {
            charges.push(id);
            return { id, payment_intent: "pi_123" };
          },
        }),
        store,
      },
    );
    expect(charges).toEqual(["ch_1"]);
    expect(upserts).toHaveLength(1);
  });

  it("uses subscription metadata only when the customer is not linked", async () => {
    const { store, upserts } = makeStore();
    await handleStripeWebhookEvent(
      event("customer.subscription.updated", { id: "sub_123" }),
      {
        stripe: makeStripe({
          retrieveSubscription: async (id) =>
            subscription({ id, customer: "cus_unknown" }) as unknown as Awaited<
              ReturnType<BillingWebhookStripe["retrieveSubscription"]>
            >,
        }),
        store,
      },
    );
    expect(upserts[0]?.accountId).toBe(ACCOUNT_ID);
  });

  it("skips a subscription with an unknown price and no plan metadata", async () => {
    const { store, upserts, events } = makeStore();
    await handleStripeWebhookEvent(
      event("customer.subscription.updated", { id: "sub_123" }),
      {
        stripe: makeStripe({
          retrieveSubscription: async (id) =>
            subscription({
              id,
              metadata: { account_id: ACCOUNT_ID },
              items: {
                data: [
                  {
                    current_period_end: NOW,
                    price: { id: "price_other", recurring: { interval: "month" } },
                  },
                ],
              },
            }) as unknown as Awaited<
              ReturnType<BillingWebhookStripe["retrieveSubscription"]>
            >,
        }),
        store,
      },
    );
    expect(upserts).toEqual([]);
    expect(events).toHaveLength(1);
  });

  it("records an event without throwing when the account row is missing", async () => {
    const { store, upserts, events } = makeStore({
      upsertBillingSubscription: async () => {
        throw new AccountStoreError(409, "conflict", "Foreign key missing.");
      },
    });
    const result = await handleStripeWebhookEvent(
      event("customer.subscription.updated", { id: "sub_123" }),
      { stripe: makeStripe(), store },
    );
    expect(result).toEqual({ handled: true, accountId: null });
    expect(upserts).toEqual([]);
    expect(events[0]).toMatchObject({ stripeSubscriptionId: "sub_123" });
  });

  it("falls back to the event object when Stripe no longer returns the subscription", async () => {
    const { store, upserts } = makeStore();
    await handleStripeWebhookEvent(
      event("customer.subscription.deleted", {
        id: "sub_123",
        object: "subscription",
        customer: "cus_known",
        status: "canceled",
        items: subscription().items,
      }),
      {
        stripe: makeStripe({
          retrieveSubscription: async () => {
            throw new StripeApiError(404, "resource_missing", "No such subscription");
          },
        }),
        store,
      },
    );
    expect(upserts[0]?.status).toBe("canceled");
  });

  it("ignores event types the app does not handle", async () => {
    const { store, events } = makeStore();
    const result = await handleStripeWebhookEvent(
      event("customer.created", { id: "cus_known" }),
      { stripe: makeStripe(), store },
    );
    expect(result).toEqual({ handled: false, accountId: null });
    expect(events).toEqual([]);
  });
});
