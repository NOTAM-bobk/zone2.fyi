#!/usr/bin/env node
/**
 * Create or reuse the zone2.fyi Stripe catalog and billing webhook endpoint.
 *
 * Reads STRIPE_SECRET_KEY from the environment (never printed). Safe to run
 * again: products are matched by metadata.zone2_plan, prices by lookup_key,
 * and the webhook endpoint by URL.
 *
 * Usage:
 *   STRIPE_SECRET_KEY=rk_test_... node scripts/stripe-setup.mjs \
 *     --webhook-url https://zone2.fyi/api/billing/webhook
 *
 * Options:
 *   --webhook-url <url>       Create or update the webhook endpoint for this URL.
 *   --tax-code <txcd_...>     Product tax code from Stripe's tax code list.
 *   --tax-behavior <exclusive|inclusive>  Price tax behavior (default: exclusive).
 *   --plus-monthly <usd>      Plus monthly price (default: 5).
 *   --plus-yearly <usd>       Plus yearly price (default: 48).
 *   --clubs-monthly <usd>     Clubs monthly price (default: 4).
 *
 * The amounts and lookup keys must stay in step with lib/billing/catalog.ts.
 */

const API_BASE = "https://api.stripe.com/v1";
const API_VERSION = "2026-12-16.endive";

// Same list as STRIPE_WEBHOOK_EVENTS in lib/billing/webhooks.ts.
const WEBHOOK_EVENTS = [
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
];

const PLANS = [
  {
    plan: "plus",
    name: "zone2.fyi Plus",
    description: "Hosted AI and background automations for zone2.fyi athletes.",
  },
  {
    plan: "clubs",
    name: "zone2.fyi Clubs",
    description: "Club rosters, shared sessions, and club chat for coaches.",
  },
];

const secretKey = (process.env.STRIPE_SECRET_KEY ?? "").trim();
if (!/^(sk|rk)_(test|live)_[A-Za-z0-9_]{8,}$/.test(secretKey)) {
  console.error(
    "Set STRIPE_SECRET_KEY to a Stripe secret key (prefer a restricted rk_ key) before running this script.",
  );
  process.exit(1);
}
const isTestMode = /^(sk|rk)_test_/.test(secretKey);

function parseArgs(argv) {
  const options = {
    webhookUrl: null,
    taxCode: null,
    taxBehavior: "exclusive",
    plusMonthly: 5,
    plusYearly: 48,
    clubsMonthly: 4,
  };
  const dollars = (name, raw) => {
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0 || value > 1000) {
      throw new Error(`${name} must be a positive dollar amount up to 1000.`);
    }
    return Math.round(value * 100);
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const next = argv[index + 1];
    if (!flag?.startsWith("--") || next === undefined) {
      throw new Error(`Unknown or incomplete option: ${String(flag)}`);
    }
    index += 1;
    if (flag === "--webhook-url") options.webhookUrl = next;
    else if (flag === "--tax-code") options.taxCode = next;
    else if (flag === "--tax-behavior") {
      if (next !== "exclusive" && next !== "inclusive") {
        throw new Error("--tax-behavior must be exclusive or inclusive.");
      }
      options.taxBehavior = next;
    } else if (flag === "--plus-monthly") options.plusMonthly = dollars(flag, next);
    else if (flag === "--plus-yearly") options.plusYearly = dollars(flag, next);
    else if (flag === "--clubs-monthly") options.clubsMonthly = dollars(flag, next);
    else throw new Error(`Unknown option: ${flag}`);
  }
  if (options.webhookUrl) {
    let url;
    try {
      url = new URL(options.webhookUrl);
    } catch {
      throw new Error("--webhook-url must be a valid https URL.");
    }
    if (url.protocol !== "https:") {
      throw new Error("--webhook-url must use https.");
    }
    if (url.username || url.password) {
      throw new Error("--webhook-url must not include credentials.");
    }
  }
  if (options.taxCode && !/^txcd_[0-9]{8}$/.test(options.taxCode)) {
    throw new Error("--tax-code must look like txcd_12345678 from Stripe's tax code list.");
  }
  return options;
}

function encodeForm(params) {
  const pairs = [];
  const add = (key, value) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => add(`${key}[${index}]`, item));
      return;
    }
    if (typeof value === "object") {
      for (const [childKey, childValue] of Object.entries(value)) {
        add(`${key}[${childKey}]`, childValue);
      }
      return;
    }
    pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  };
  for (const [key, value] of Object.entries(params ?? {})) add(key, value);
  return pairs.join("&");
}

async function stripe(method, path, params, options = {}) {
  const encoded = encodeForm(params);
  const isGet = method === "GET";
  const url = `${API_BASE}${path}${isGet && encoded ? `?${encoded}` : ""}`;
  const headers = {
    Authorization: `Bearer ${secretKey}`,
    "Stripe-Version": API_VERSION,
    Accept: "application/json",
  };
  if (!isGet) headers["Content-Type"] = "application/x-www-form-urlencoded";
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: isGet ? undefined : encoded,
    });
  } catch {
    const error = new Error(`Could not reach Stripe for ${method} ${path}.`);
    error.status = 0;
    throw error;
  }
  const text = await response.text().catch(() => "");
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (!response.ok) {
    const detail = parsed?.error;
    const error = new Error(
      `${method} ${path} failed (${response.status}): ${detail?.message ?? "Stripe error"}${
        detail?.code ? ` [${detail.code}]` : ""
      }`,
    );
    error.status = response.status;
    error.code = detail?.code;
    throw error;
  }
  return parsed ?? {};
}

async function findProduct(plan) {
  let startingAfter;
  for (let page = 0; page < 10; page += 1) {
    const list = await stripe("GET", "/products", {
      active: true,
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    const data = Array.isArray(list.data) ? list.data : [];
    const found = data.find((product) => product.metadata?.zone2_plan === plan);
    if (found) return found;
    const last = data[data.length - 1];
    if (!list.has_more || !last?.id) break;
    startingAfter = last.id;
  }
  return null;
}

async function ensureProduct(definition, taxCode) {
  const existing = await findProduct(definition.plan);
  if (existing) {
    if (taxCode && existing.tax_code !== taxCode) {
      const updated = await stripe("POST", `/products/${encodeURIComponent(existing.id)}`, {
        tax_code: taxCode,
      });
      return { product: updated, created: false, changed: true };
    }
    return { product: existing, created: false, changed: false };
  }
  const product = await stripe(
    "POST",
    "/products",
    {
      name: definition.name,
      description: definition.description,
      metadata: { zone2_plan: definition.plan },
      ...(taxCode ? { tax_code: taxCode } : {}),
    },
    { idempotencyKey: `zone2-product-${definition.plan}` },
  );
  return { product, created: true, changed: false };
}

async function findActivePriceByLookupKey(lookupKey) {
  const list = await stripe(
    "GET",
    `/prices?lookup_keys[]=${encodeURIComponent(lookupKey)}&active=true&limit=1`,
  );
  return Array.isArray(list.data) && list.data.length > 0 ? list.data[0] : null;
}

async function ensurePrice(offer, productId, taxBehavior) {
  const existing = await findActivePriceByLookupKey(offer.lookupKey);
  const matches =
    existing &&
    existing.product === productId &&
    existing.unit_amount === offer.amountCents &&
    existing.currency === offer.currency &&
    existing.recurring?.interval === offer.interval &&
    existing.tax_behavior === taxBehavior;
  if (matches) {
    return { price: existing, created: false, replaced: null };
  }
  const price = await stripe(
    "POST",
    "/prices",
    {
      product: productId,
      unit_amount: offer.amountCents,
      currency: offer.currency,
      recurring: { interval: offer.interval },
      lookup_key: offer.lookupKey,
      tax_behavior: taxBehavior,
      metadata: { zone2_plan: offer.plan },
      ...(existing ? { transfer_lookup_key: true } : {}),
    },
    {
      idempotencyKey: `zone2-price-${offer.lookupKey}-${offer.amountCents}-${taxBehavior}`,
    },
  );
  let replaced = null;
  if (existing) {
    try {
      await stripe("POST", `/prices/${encodeURIComponent(existing.id)}`, {
        active: false,
      });
      replaced = existing.id;
    } catch {
      replaced = existing.id;
    }
  }
  return { price, created: true, replaced };
}

async function ensureWebhook(webhookUrl) {
  const list = await stripe("GET", "/webhook_endpoints", { limit: 100 });
  const data = Array.isArray(list.data) ? list.data : [];
  const existing = data.find((endpoint) => endpoint.url === webhookUrl);
  if (existing) {
    await stripe("POST", `/webhook_endpoints/${encodeURIComponent(existing.id)}`, {
      enabled_events: WEBHOOK_EVENTS,
      description: "zone2.fyi billing",
      disabled: false,
    });
    return { id: existing.id, created: false, secret: null };
  }
  const params = {
    url: webhookUrl,
    enabled_events: WEBHOOK_EVENTS,
    description: "zone2.fyi billing",
    metadata: { zone2: "billing" },
  };
  let endpoint;
  try {
    endpoint = await stripe("POST", "/webhook_endpoints", {
      ...params,
      api_version: API_VERSION,
    });
  } catch (error) {
    // Older Stripe accounts may not accept the newest version on webhooks
    // yet. Fall back to the account's default version, which the handlers
    // also support.
    if (error.status !== 400) throw error;
    endpoint = await stripe("POST", "/webhook_endpoints", params);
  }
  return { id: endpoint.id, created: true, secret: endpoint.secret ?? null };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const offers = [
    {
      envKey: "STRIPE_PRICE_PLUS_MONTHLY",
      lookupKey: "zone2_plus_month",
      plan: "plus",
      interval: "month",
      amountCents: options.plusMonthly,
    },
    {
      envKey: "STRIPE_PRICE_PLUS_YEARLY",
      lookupKey: "zone2_plus_year",
      plan: "plus",
      interval: "year",
      amountCents: options.plusYearly,
    },
    {
      envKey: "STRIPE_PRICE_CLUBS_MONTHLY",
      lookupKey: "zone2_clubs_month",
      plan: "clubs",
      interval: "month",
      amountCents: options.clubsMonthly,
    },
  ];

  console.log(`Stripe mode: ${isTestMode ? "test (sandbox)" : "live"}`);
  const productIds = new Map();
  for (const definition of PLANS) {
    const result = await ensureProduct(definition, options.taxCode);
    productIds.set(definition.plan, result.product.id);
    console.log(
      `${result.created ? "Created" : result.changed ? "Updated" : "Found"} product ${definition.plan}: ${result.product.id}`,
    );
  }

  const prices = new Map();
  for (const offer of offers) {
    const productId = productIds.get(offer.plan);
    const result = await ensurePrice(
      { ...offer, currency: "usd" },
      productId,
      options.taxBehavior,
    );
    prices.set(offer.envKey, result.price.id);
    const amount = (offer.amountCents / 100).toFixed(2);
    console.log(
      `${result.created ? "Created" : "Found"} price ${offer.lookupKey} ($${amount} / ${offer.interval}): ${result.price.id}${
        result.replaced ? ` (archived old price ${result.replaced})` : ""
      }`,
    );
  }

  let webhook = null;
  if (options.webhookUrl) {
    webhook = await ensureWebhook(options.webhookUrl);
    console.log(
      `${webhook.created ? "Created" : "Updated"} webhook endpoint: ${webhook.id}`,
    );
  }

  console.log("\nServer environment variables (add to your host and project secrets):");
  console.log(`STRIPE_PRICE_PLUS_MONTHLY=${prices.get("STRIPE_PRICE_PLUS_MONTHLY")}`);
  console.log(`STRIPE_PRICE_PLUS_YEARLY=${prices.get("STRIPE_PRICE_PLUS_YEARLY")}`);
  console.log(`STRIPE_PRICE_CLUBS_MONTHLY=${prices.get("STRIPE_PRICE_CLUBS_MONTHLY")}`);
  if (webhook?.secret) {
    console.log(`STRIPE_WEBHOOK_SECRET=${webhook.secret}`);
  } else if (webhook) {
    console.log(
      "STRIPE_WEBHOOK_SECRET=<unchanged: copy it from Stripe Dashboard -> Developers -> Webhooks -> zone2.fyi billing, or delete the endpoint and run this script again>",
    );
  } else {
    console.log("STRIPE_WEBHOOK_SECRET=<run again with --webhook-url https://<your host>/api/billing/webhook>");
  }
  console.log("STRIPE_SECRET_KEY=<already set; use a restricted rk_ key with the permissions in docs/PRD-stripe-billing.md>");

  console.log("\nNext steps:");
  console.log("1. Run supabase/migrations/20270103000000_billing.sql in the Supabase SQL editor.");
  console.log("2. Activate the Customer Portal in Stripe Dashboard -> Settings -> Billing -> Customer portal (test and live modes are separate).");
  console.log("3. Add STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET to your host, and to project secrets if agents should run billing checks.");
  console.log("4. Keep PRICE variables unset until the Plus features are gated and the public copy is updated.");
  console.log("5. Test with card 4242 4242 4242 4242 in test mode before switching to live keys.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Stripe setup failed.");
  process.exit(1);
});
