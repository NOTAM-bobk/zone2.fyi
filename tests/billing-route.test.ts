import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET as getBilling } from "@/app/api/billing/route";
import { POST as startCheckout } from "@/app/api/billing/checkout/route";
import { POST as startPortal } from "@/app/api/billing/portal/route";
import { GET as getInvoices } from "@/app/api/billing/invoices/route";
import { POST as postWebhook } from "@/app/api/billing/webhook/route";
import { computeStripeSignature } from "@/lib/billing/signature";
import type { BillingInvoiceView, BillingView } from "@/lib/billing/entitlements";
import type { SessionPayload } from "@/lib/session";

const ORIGIN = "http://localhost:3000";
const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const WEBHOOK_SECRET = "whsec_test_secret_1234567890";
const SECRET_KEY = "rk_test_billing1234567890";
const PUBLIC_ID = "Z2-ME234567";

let mockSession: SessionPayload | null = null;

vi.mock("@/lib/session-server", () => ({
  readSessionFromCookies: vi.fn(async () => mockSession),
}));

const ACCOUNT = {
  id: ACCOUNT_ID,
  email: "sam@example.com",
  publicId: PUBLIC_ID,
  displayName: "Sam Lee",
  namePublic: false,
};

type StripeCall = {
  method: string;
  path: string;
  params: URLSearchParams;
  headers: Record<string, string>;
};

const store = {
  stripeCalls: [] as StripeCall[],
  customers: new Map<string, string>(),
  subscriptions: new Map<string, Record<string, unknown>>(),
  events: [] as Record<string, unknown>[],
  invoices: [] as Record<string, unknown>[],
  subscriptionForStripe: null as Record<string, unknown> | null,
  customerSequence: 0,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      const method = (init?.method ?? "GET").toUpperCase();
      const headers: Record<string, string> = {};
      if (init?.headers && !(init.headers instanceof Headers)) {
        for (const [key, value] of Object.entries(
          init.headers as Record<string, string>,
        )) {
          headers[key.toLowerCase()] = String(value);
        }
      }

      if (url.hostname === "api.stripe.com") {
        const bodyText = typeof init?.body === "string" ? init.body : "";
        const params = new URLSearchParams(
          method === "GET" ? url.search : bodyText,
        );
        const path = url.pathname.replace(/^\/v1/, "");
        store.stripeCalls.push({ method, path, params, headers });

        if (method === "POST" && path === "/customers") {
          store.customerSequence += 1;
          const id = `cus_created${store.customerSequence}`;
          store.customers.set(ACCOUNT_ID, id);
          return json({ id });
        }
        if (method === "POST" && path === "/checkout/sessions") {
          return json({
            id: "cs_test_123",
            url: "https://checkout.stripe.com/c/pay/cs_test_123",
            mode: "subscription",
          });
        }
        if (method === "POST" && path === "/billing_portal/sessions") {
          return json({
            id: "bps_1",
            url: "https://billing.stripe.com/p/session/abc",
          });
        }
        if (method === "GET" && path === "/invoices") {
          expect(params.get("customer")).toBe("cus_created1");
          return json({ data: store.invoices, has_more: false });
        }
        if (method === "GET" && path.startsWith("/subscriptions/")) {
          if (store.subscriptionForStripe) return json(store.subscriptionForStripe);
          return json(
            { error: { code: "resource_missing", message: "No such subscription" } },
            404,
          );
        }
        return json({ error: { code: "unexpected", message: path } }, 400);
      }

      if (url.hostname === "db.example.test") {
        const table = url.pathname.replace("/rest/v1/", "");
        const body =
          typeof init?.body === "string"
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : null;

        if (table === "mytempo_billing_customers") {
          if (method === "GET") {
            const accountFilter = url.searchParams.get("account_id");
            const customerFilter = url.searchParams.get("stripe_customer_id");
            const rows = [];
            for (const [accountId, customerId] of store.customers) {
              if (accountFilter && accountFilter !== `eq.${accountId}`) continue;
              if (customerFilter && customerFilter !== `eq.${customerId}`) continue;
              rows.push({ account_id: accountId, stripe_customer_id: customerId });
            }
            return json(rows);
          }
          if (method === "POST" && body) {
            const accountId = String(body.account_id);
            if (!store.customers.has(accountId)) {
              store.customers.set(accountId, String(body.stripe_customer_id));
            }
            return new Response(null, { status: 201 });
          }
        }

        if (table === "mytempo_billing_subscriptions") {
          if (method === "GET") {
            const filter = url.searchParams.get("account_id") ?? "";
            const rows = [...store.subscriptions.values()].filter(
              (row) => row.account_id === filter.replace(/^eq\./, ""),
            );
            return json(rows);
          }
          if (method === "POST" && body) {
            const id = String(body.stripe_subscription_id);
            store.subscriptions.set(id, {
              ...(store.subscriptions.get(id) ?? {}),
              ...body,
            });
            return new Response(null, { status: 201 });
          }
        }

        if (table === "mytempo_billing_events" && method === "POST" && body) {
          store.events.push(body);
          return new Response(null, { status: 201 });
        }
        return json([], 200);
      }

      throw new Error(`Unexpected fetch: ${method} ${url.href}`);
    }),
  );
}

function accountSession(): SessionPayload {
  return {
    v: 1,
    sid: "test-session-id-123456",
    iat: 1_700_000_000,
    exp: 1_800_000_000,
    account: ACCOUNT,
  };
}

function demoSession(): SessionPayload {
  return {
    v: 1,
    sid: "test-session-id-123456",
    demo: true,
    demoDate: "2026-12-27",
    iat: 1_700_000_000,
    exp: 1_800_000_000,
  };
}

function makeRequest(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    origin?: string | null;
    rawBody?: string;
    headers?: Record<string, string>;
  } = {},
): NextRequest {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = {
    host: "localhost:3000",
    ...(options.headers ?? {}),
  };
  if (method !== "GET") {
    if (options.origin === null) headers["sec-fetch-site"] = "same-origin";
    else headers.origin = options.origin ?? ORIGIN;
  }
  if (options.body !== undefined || options.rawBody !== undefined) {
    headers["content-type"] = "application/json";
  }
  return new NextRequest(`${ORIGIN}${path}`, {
    method,
    headers,
    body:
      options.rawBody ??
      (options.body === undefined ? undefined : JSON.stringify(options.body)),
  });
}

function seedSubscription(overrides: Record<string, unknown> = {}) {
  store.subscriptions.set("sub_stored1", {
    stripe_subscription_id: "sub_stored1",
    account_id: ACCOUNT_ID,
    stripe_customer_id: "cus_created1",
    plan: "plus",
    price_id: "price_plus_month",
    billing_interval: "month",
    status: "active",
    cancel_at_period_end: false,
    current_period_end: "2027-01-27T10:00:00.000Z",
    ...overrides,
  });
}

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://db.example.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-test-key-1234567890");
  vi.stubEnv("STRIPE_SECRET_KEY", SECRET_KEY);
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", WEBHOOK_SECRET);
  vi.stubEnv("STRIPE_PRICE_PLUS_MONTHLY", "price_plus_month");
  vi.stubEnv("STRIPE_PRICE_PLUS_YEARLY", "price_plus_year");
  vi.stubEnv("STRIPE_PRICE_CLUBS_MONTHLY", "price_clubs_month");
  store.stripeCalls = [];
  store.customers.clear();
  store.subscriptions.clear();
  store.events = [];
  store.invoices = [];
  store.subscriptionForStripe = null;
  store.customerSequence = 0;
  mockSession = accountSession();
  installFetch();
});

afterEach(() => {
  mockSession = null;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/billing", () => {
  it("requires a signed-in zone2 account", async () => {
    mockSession = null;
    const signedOut = await getBilling();
    expect(signedOut.status).toBe(401);
    mockSession = demoSession();
    const demo = await getBilling();
    expect(demo.status).toBe(401);
  });

  it("returns the free plan and configured offers for a new account", async () => {
    const response = await getBilling();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const payload = (await response.json()) as { ok: true; billing: BillingView };
    expect(payload.billing).toMatchObject({
      stripeReady: true,
      storeReady: true,
      hasCustomer: false,
      entitlements: { plus: false, clubs: false },
    });
    expect(payload.billing.offers.map((offer) => offer.id)).toEqual([
      "plus_monthly",
      "plus_yearly",
      "clubs_monthly",
    ]);
    expect(payload.billing.offers[0]).toMatchObject({
      plan: "plus",
      name: "Plus",
      interval: "month",
      amount: 500,
      currency: "usd",
    });
  });

  it("reports an active Plus subscription as an entitlement", async () => {
    store.customers.set(ACCOUNT_ID, "cus_created1");
    seedSubscription();
    const response = await getBilling();
    const payload = (await response.json()) as { billing: BillingView };
    expect(payload.billing.hasCustomer).toBe(true);
    expect(payload.billing.entitlements).toEqual({ plus: true, clubs: false });
    expect(payload.billing.subscriptions[0]).toMatchObject({
      plan: "plus",
      status: "active",
      active: true,
      paymentIssue: false,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: "2027-01-27T10:00:00.000Z",
    });
  });

  it("hides offers and reports a payment issue when appropriate", async () => {
    vi.stubEnv("STRIPE_PRICE_PLUS_MONTHLY", "");
    vi.stubEnv("STRIPE_PRICE_PLUS_YEARLY", "");
    vi.stubEnv("STRIPE_PRICE_CLUBS_MONTHLY", "");
    store.customers.set(ACCOUNT_ID, "cus_created1");
    seedSubscription({ status: "past_due" });
    const response = await getBilling();
    const payload = (await response.json()) as { billing: BillingView };
    expect(payload.billing.offers).toEqual([]);
    expect(payload.billing.entitlements.plus).toBe(true);
    expect(payload.billing.subscriptions[0]).toMatchObject({
      status: "past_due",
      active: true,
      paymentIssue: true,
    });
  });
});

describe("POST /api/billing/checkout", () => {
  it("rejects cross-site and signed-out requests", async () => {
    const crossSite = await startCheckout(
      makeRequest("/api/billing/checkout", {
        method: "POST",
        origin: "https://evil.example",
        body: { offer: "plus_monthly" },
      }),
    );
    expect(crossSite.status).toBe(403);

    mockSession = null;
    const signedOut = await startCheckout(
      makeRequest("/api/billing/checkout", {
        method: "POST",
        body: { offer: "plus_monthly" },
      }),
    );
    expect(signedOut.status).toBe(401);
  });

  it("validates the offer", async () => {
    const unknown = await startCheckout(
      makeRequest("/api/billing/checkout", {
        method: "POST",
        body: { offer: "gold" },
      }),
    );
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).error).toMatchObject({
      code: "validation_error",
      field: "offer",
    });

    const extra = await startCheckout(
      makeRequest("/api/billing/checkout", {
        method: "POST",
        body: { offer: "plus_monthly", price: "price_cheap" },
      }),
    );
    expect(extra.status).toBe(400);
    expect(store.stripeCalls).toEqual([]);
  });

  it("creates the Stripe customer once and opens subscription Checkout", async () => {
    store.invoices = [];
    const first = await startCheckout(
      makeRequest("/api/billing/checkout", {
        method: "POST",
        body: { offer: "plus_monthly" },
      }),
    );
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect(await first.json()).toEqual({
      ok: true,
      url: "https://checkout.stripe.com/c/pay/cs_test_123",
    });

    const customerCall = store.stripeCalls.find(
      (call) => call.method === "POST" && call.path === "/customers",
    );
    expect(customerCall?.params.get("email")).toBe("sam@example.com");
    expect(customerCall?.params.get("metadata[account_id]")).toBe(ACCOUNT_ID);
    expect(customerCall?.headers["idempotency-key"]).toBe(
      `zone2-customer-${ACCOUNT_ID}`,
    );

    const checkoutCall = store.stripeCalls.find(
      (call) => call.method === "POST" && call.path === "/checkout/sessions",
    );
    expect(checkoutCall?.headers["stripe-version"]).toBe("2026-12-16.endive");
    const params = checkoutCall!.params;
    expect(params.get("mode")).toBe("subscription");
    expect(params.get("customer")).toBe("cus_created1");
    expect(params.get("client_reference_id")).toBe(ACCOUNT_ID);
    expect(params.get("line_items[0][price]")).toBe("price_plus_month");
    expect(params.get("line_items[0][quantity]")).toBe("1");
    expect(params.get("allow_promotion_codes")).toBe("true");
    expect(params.get("metadata[account_id]")).toBe(ACCOUNT_ID);
    expect(params.get("metadata[plan]")).toBe("plus");
    expect(params.get("subscription_data[metadata][account_id]")).toBe(
      ACCOUNT_ID,
    );
    expect(params.get("subscription_data[metadata][plan]")).toBe("plus");
    expect(params.get("success_url")).toBe(
      `${ORIGIN}/settings?billing=success#billing`,
    );
    expect(params.get("cancel_url")).toBe(
      `${ORIGIN}/settings?billing=cancel#billing`,
    );
    expect(params.get("integration_identifier")).toMatch(
      /^zone2_checkout_plus_monthly_[a-z]{8}$/,
    );
    // Dynamic payment methods: never pin payment_method_types.
    for (const key of params.keys()) {
      expect(key).not.toContain("payment_method_types");
      expect(key).not.toContain("automatic_tax");
    }
    expect(store.customers.get(ACCOUNT_ID)).toBe("cus_created1");

    const second = await startCheckout(
      makeRequest("/api/billing/checkout", {
        method: "POST",
        body: { offer: "plus_yearly" },
      }),
    );
    expect(second.status).toBe(200);
    const customerCalls = store.stripeCalls.filter(
      (call) => call.method === "POST" && call.path === "/customers",
    );
    expect(customerCalls).toHaveLength(1);
    const yearly = store.stripeCalls
      .filter((call) => call.path === "/checkout/sessions")
      .at(-1)!;
    expect(yearly.params.get("line_items[0][price]")).toBe("price_plus_year");
    expect(yearly.params.get("integration_identifier")).toMatch(
      /^zone2_checkout_plus_yearly_[a-z]{8}$/,
    );
  });

  it("returns 503 when the offer has no Stripe Price ID", async () => {
    vi.stubEnv("STRIPE_PRICE_PLUS_MONTHLY", "");
    const response = await startCheckout(
      makeRequest("/api/billing/checkout", {
        method: "POST",
        body: { offer: "plus_monthly" },
      }),
    );
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("billing_not_configured");
    expect(store.stripeCalls).toEqual([]);
  });
});

describe("POST /api/billing/portal", () => {
  it("asks for checkout first when there is no billing customer", async () => {
    const response = await startPortal(
      makeRequest("/api/billing/portal", { method: "POST", origin: null }),
    );
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe("no_billing_account");
  });

  it("opens the Customer Portal for the linked customer", async () => {
    store.customers.set(ACCOUNT_ID, "cus_created1");
    const response = await startPortal(
      makeRequest("/api/billing/portal", { method: "POST" }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      url: "https://billing.stripe.com/p/session/abc",
    });
    const portalCall = store.stripeCalls.find(
      (call) => call.path === "/billing_portal/sessions",
    );
    expect(portalCall?.params.get("customer")).toBe("cus_created1");
    expect(portalCall?.params.get("return_url")).toBe(
      `${ORIGIN}/settings?billing=portal#billing`,
    );
  });
});

describe("GET /api/billing/invoices", () => {
  it("lists recent Stripe invoices and drops non-Stripe links", async () => {
    store.customers.set(ACCOUNT_ID, "cus_created1");
    store.invoices = [
      {
        id: "in_1",
        number: "ZONE2-0001",
        status: "paid",
        paid: true,
        currency: "usd",
        total: 500,
        amount_paid: 500,
        created: 1_800_000_000,
        hosted_invoice_url: "https://invoice.stripe.com/i/acct_123/test",
        invoice_pdf: "https://pay.stripe.com/invoice/123/pdf",
      },
      {
        id: "in_2",
        status: "open",
        currency: "usd",
        total: 4800,
        amount_paid: 0,
        created: 1_800_100_000,
        hosted_invoice_url: "https://evil.example/invoice",
        invoice_pdf: "http://invoice.stripe.com/not-https",
      },
    ];
    const response = await getInvoices();
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      ok: true;
      available: boolean;
      invoices: BillingInvoiceView[];
    };
    expect(payload.available).toBe(true);
    expect(payload.invoices).toHaveLength(2);
    expect(payload.invoices[0]).toMatchObject({
      id: "in_1",
      number: "ZONE2-0001",
      paid: true,
      amountPaid: 500,
      total: 500,
      hostedUrl: "https://invoice.stripe.com/i/acct_123/test",
      pdfUrl: "https://pay.stripe.com/invoice/123/pdf",
    });
    expect(payload.invoices[1]).toMatchObject({
      id: "in_2",
      paid: false,
      hostedUrl: null,
      pdfUrl: null,
    });
  });

  it("returns an empty list without a billing customer or Stripe key", async () => {
    const empty = await getInvoices();
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({
      ok: true,
      available: true,
      invoices: [],
    });

    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const off = await getInvoices();
    expect(await off.json()).toEqual({
      ok: true,
      available: false,
      invoices: [],
    });
  });
});

async function signedWebhookRequest(body: unknown, secret = WEBHOOK_SECRET) {
  const raw = JSON.stringify(body);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = await computeStripeSignature(raw, timestamp, secret);
  return makeRequest("/api/billing/webhook", {
    method: "POST",
    origin: null,
    rawBody: raw,
    headers: { "stripe-signature": `t=${timestamp},v1=${signature}` },
  });
}

describe("POST /api/billing/webhook", () => {
  it("rejects a missing or wrong signature", async () => {
    const body = {
      id: "evt_1",
      type: "customer.subscription.updated",
      data: { object: { id: "sub_1" } },
    };
    const bad = await postWebhook(await signedWebhookRequest(body, "whsec_wrong_secret_1234567890"));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe("invalid_signature");

    const missing = await postWebhook(
      makeRequest("/api/billing/webhook", {
        method: "POST",
        origin: null,
        rawBody: JSON.stringify(body),
      }),
    );
    expect(missing.status).toBe(400);
    expect(store.subscriptions.size).toBe(0);
  });

  it("returns 503 when billing secrets are missing", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    const response = await postWebhook(
      await signedWebhookRequest({
        id: "evt_1",
        type: "customer.subscription.updated",
        data: { object: { id: "sub_1" } },
      }),
    );
    expect(response.status).toBe(503);
  });

  it("stores a subscription after a signed subscription event", async () => {
    store.customers.set(ACCOUNT_ID, "cus_created1");
    store.subscriptionForStripe = {
      id: "sub_webhook1",
      customer: "cus_created1",
      status: "active",
      cancel_at_period_end: false,
      metadata: { account_id: ACCOUNT_ID, plan: "plus" },
      items: {
        data: [
          {
            current_period_end: 1_800_000_000,
            price: { id: "price_plus_month", recurring: { interval: "month" } },
          },
        ],
      },
    };
    const response = await postWebhook(
      await signedWebhookRequest({
        id: "evt_webhook_1",
        type: "customer.subscription.updated",
        data: { object: { id: "sub_webhook1", object: "subscription" } },
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true });
    expect(store.subscriptions.get("sub_webhook1")).toMatchObject({
      account_id: ACCOUNT_ID,
      stripe_customer_id: "cus_created1",
      plan: "plus",
      price_id: "price_plus_month",
      billing_interval: "month",
      status: "active",
      cancel_at_period_end: false,
      current_period_end: new Date(1_800_000_000 * 1000).toISOString(),
    });
    expect(store.events).toEqual([
      {
        id: "evt_webhook_1",
        type: "customer.subscription.updated",
        account_id: ACCOUNT_ID,
        stripe_subscription_id: "sub_webhook1",
      },
    ]);

    const billing = (await (await getBilling()).json()) as { billing: BillingView };
    expect(billing.billing.entitlements.plus).toBe(true);
  });
});
