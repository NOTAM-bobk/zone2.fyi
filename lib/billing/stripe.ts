import { stripeSecretKey } from "@/lib/billing/config";

/**
 * Small server-only Stripe REST client on `fetch`.
 *
 * zone2.fyi talks to Postgres and other providers over REST so the same code
 * runs on Vercel and Cloudflare Workers without a Node HTTP agent. Requests
 * always send an explicit API version and never log the secret key.
 */

export const STRIPE_API_BASE = "https://api.stripe.com/v1";
export const STRIPE_API_VERSION = "2026-12-16.endive";

const REQUEST_TIMEOUT_MS = 15_000;
const RESOURCE_ID_PATTERN = /^[A-Za-z0-9_]{3,120}$/;
const CUSTOMER_ID_PATTERN = /^cus_[A-Za-z0-9_]{3,120}$/;

export type StripeRequestOptions = { idempotencyKey?: string };

export class StripeApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly type?: string,
    readonly param?: string,
  ) {
    super(message);
    this.name = "StripeApiError";
  }
}

export type StripeList<T> = {
  data: T[];
  has_more?: boolean;
};

export type StripeCustomer = { id: string };

export type StripePrice = {
  id: string;
  recurring?: { interval?: string | null } | null;
};

export type StripeSubscriptionItem = {
  current_period_end?: number | null;
  price?: StripePrice | null;
};

export type StripeSubscription = {
  id: string;
  customer?: string | { id?: string } | null;
  status: string;
  cancel_at_period_end?: boolean | null;
  current_period_end?: number | null;
  metadata?: Record<string, string> | null;
  items?: { data?: StripeSubscriptionItem[] | null } | null;
};

export type StripeCheckoutSession = {
  id: string;
  url?: string | null;
  mode?: string | null;
  payment_status?: string | null;
  customer?: string | { id?: string } | null;
  subscription?: string | { id?: string } | null;
  client_reference_id?: string | null;
  metadata?: Record<string, string> | null;
};

export type StripePortalSession = {
  id?: string;
  url?: string | null;
};

export type StripeInvoice = {
  id: string;
  number?: string | null;
  status?: string | null;
  paid?: boolean | null;
  currency?: string | null;
  total?: number | null;
  amount_paid?: number | null;
  created?: number | null;
  hosted_invoice_url?: string | null;
  invoice_pdf?: string | null;
  parent?: {
    type?: string | null;
    subscription_details?: {
      subscription?: string | { id?: string } | null;
    } | null;
  } | null;
  subscription?: string | { id?: string } | null;
};

export type StripeCharge = {
  id: string;
  payment_intent?: string | { id?: string } | null;
};

export type StripeInvoicePayment = {
  id?: string;
  invoice?: string | { id?: string } | null;
  status?: string | null;
};

/**
 * Flatten nested parameters into Stripe's form encoding:
 * `{ line_items: [{ price, quantity }] }` becomes
 * `line_items[0][price]=...&line_items[0][quantity]=1`.
 */
export function encodeStripeForm(
  params: Record<string, unknown> | undefined,
): string {
  const pairs: string[] = [];
  const add = (key: string, value: unknown): void => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => add(`${key}[${index}]`, item));
      return;
    }
    if (typeof value === "object") {
      for (const [childKey, childValue] of Object.entries(
        value as Record<string, unknown>,
      )) {
        add(`${key}[${childKey}]`, childValue);
      }
      return;
    }
    pairs.push(
      `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`,
    );
  };
  for (const [key, value] of Object.entries(params ?? {})) add(key, value);
  return pairs.join("&");
}

function assertStripeId(id: string): string {
  if (!RESOURCE_ID_PATTERN.test(id)) {
    throw new StripeApiError(400, "invalid_request", "Invalid Stripe object ID.");
  }
  return id;
}

export class StripeClient {
  constructor(
    private readonly secretKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async request<T>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    params?: Record<string, unknown>,
    options: StripeRequestOptions = {},
  ): Promise<T> {
    const encoded = encodeStripeForm(params);
    const isGet = method === "GET";
    const url = `${STRIPE_API_BASE}${path}${isGet && encoded ? `?${encoded}` : ""}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.secretKey}`,
      "Stripe-Version": STRIPE_API_VERSION,
      Accept: "application/json",
    };
    if (!isGet) headers["Content-Type"] = "application/x-www-form-urlencoded";
    if (options.idempotencyKey) {
      headers["Idempotency-Key"] = options.idempotencyKey;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        body: isGet ? undefined : encoded,
        cache: "no-store",
        signal: controller.signal,
      });
    } catch {
      throw new StripeApiError(
        0,
        "stripe_unreachable",
        "The billing service could not be reached.",
      );
    } finally {
      clearTimeout(timer);
    }

    const text = await response.text().catch(() => "");
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const error =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as {
              error?: {
                code?: unknown;
                message?: unknown;
                type?: unknown;
                param?: unknown;
              };
            }).error
          : undefined;
      throw new StripeApiError(
        response.status,
        typeof error?.code === "string"
          ? error.code
          : `http_${response.status}`,
        typeof error?.message === "string"
          ? error.message
          : "The billing service returned an error.",
        typeof error?.type === "string" ? error.type : undefined,
        typeof error?.param === "string" ? error.param : undefined,
      );
    }

    return (parsed ?? {}) as T;
  }

  createCustomer(input: {
    email: string;
    accountId: string;
    publicId: string;
    idempotencyKey?: string;
  }): Promise<StripeCustomer> {
    return this.request<StripeCustomer>(
      "POST",
      "/customers",
      {
        email: input.email,
        description: `zone2.fyi ${input.publicId}`,
        metadata: { account_id: input.accountId, public_id: input.publicId },
      },
      { idempotencyKey: input.idempotencyKey },
    );
  }

  createCheckoutSession(
    params: Record<string, unknown>,
  ): Promise<StripeCheckoutSession> {
    return this.request<StripeCheckoutSession>(
      "POST",
      "/checkout/sessions",
      params,
    );
  }

  createPortalSession(
    params: Record<string, unknown>,
  ): Promise<StripePortalSession> {
    return this.request<StripePortalSession>(
      "POST",
      "/billing_portal/sessions",
      params,
    );
  }

  async retrieveSubscription(id: string): Promise<StripeSubscription> {
    return this.request<StripeSubscription>(
      "GET",
      `/subscriptions/${encodeURIComponent(assertStripeId(id))}`,
    );
  }

  /** Cancel a subscription immediately. Stripe keeps canceled subscriptions readable. */
  async cancelSubscription(id: string): Promise<StripeSubscription> {
    return this.request<StripeSubscription>(
      "DELETE",
      `/subscriptions/${encodeURIComponent(assertStripeId(id))}`,
    );
  }

  async listInvoices(
    customerId: string,
    limit = 12,
  ): Promise<StripeList<StripeInvoice>> {
    if (!CUSTOMER_ID_PATTERN.test(customerId)) {
      throw new StripeApiError(400, "invalid_request", "Invalid Stripe customer ID.");
    }
    return this.request<StripeList<StripeInvoice>>("GET", "/invoices", {
      customer: customerId,
      limit: Math.min(Math.max(Math.trunc(limit), 1), 100),
    });
  }

  async retrieveInvoice(id: string): Promise<StripeInvoice> {
    return this.request<StripeInvoice>(
      "GET",
      `/invoices/${encodeURIComponent(assertStripeId(id))}`,
    );
  }

  async retrieveCharge(id: string): Promise<StripeCharge> {
    return this.request<StripeCharge>(
      "GET",
      `/charges/${encodeURIComponent(assertStripeId(id))}`,
    );
  }

  listInvoicePayments(input: {
    paymentIntentId: string;
    startingAfter?: string;
  }): Promise<StripeList<StripeInvoicePayment>> {
    return this.request<StripeList<StripeInvoicePayment>>(
      "GET",
      "/invoice_payments",
      {
        payment: {
          type: "payment_intent",
          payment_intent: input.paymentIntentId,
        },
        status: "paid",
        limit: 10,
        ...(input.startingAfter ? { starting_after: input.startingAfter } : {}),
      },
    );
  }
}

/** A client when STRIPE_SECRET_KEY is set, else null. */
export function getStripeClient(): StripeClient | null {
  const key = stripeSecretKey();
  return key ? new StripeClient(key) : null;
}
