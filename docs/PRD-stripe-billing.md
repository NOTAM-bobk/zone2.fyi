# Stripe billing plan for zone2.fyi

Status: foundation built; live catalog and keys still to connect.
Last updated: 2026-12-27.

## 1. Business and goal

- **Business:** zone2.fyi (`https://zone2.fyi`) helps endurance athletes train
  with their connected wearables: training insights, planning the next
  sessions, a coach connection, and long-term progression.
- **Goal:** add an optional paid plan ("Plus") and turn on the Clubs add-on
  when it ships, without changing the free core training dashboard.
- **Stripe products needed:** Billing, Invoicing, Payments.
- **How payments arrive:** online, self-serve, from the athlete's browser, in
  one currency (USD), through Stripe-hosted pages. No marketplace, no payouts
  to third parties, so Stripe Connect is not needed.

## 2. How the plan was made

- `claude plugin install stripe@anthropic-plugin-directory` could not run:
  there is no `claude` CLI in this workspace.
- The Stripe MCP server (`https://mcp.stripe.com`) and its
  `stripe_implementation_planner` tool are not available in this host, and no
  Stripe account is authenticated yet.
- Fallback used: `npx skills add https://docs.stripe.com`, which installed the
  official Stripe skills in `.claude/skills/` (`stripe-best-practices`,
  `stripe-implementation-planner`, `stripe-docs`, and others).
- The planner skill's preferred path (`stripe tools plan`) needs the Stripe CLI
  and an authenticated Stripe account. Neither is present, so this plan comes
  from the official skills and docs and follows their rules:
  Checkout Sessions for subscriptions, Customer Portal for self-service,
  webhooks for every subscription state change, dynamic payment methods, and
  Stripe Tax handled deliberately.

## 3. Recommended Stripe setup

| Need | Stripe product and API | In zone2.fyi |
| --- | --- | --- |
| Recurring Plus plan | Billing: Products + Prices + Subscriptions | One Product "zone2.fyi Plus" with two Prices: $5 a month and $48 a year (20% off) |
| Clubs add-on (later) | Billing: one Product per plan | One Product "zone2.fyi Clubs" with one Price: $4 a month, matching the Clubs page |
| Collect payment | Payments through Checkout Sessions (`mode: "subscription"`) | Hosted Checkout page opened from `POST /api/billing/checkout` |
| Change card, plan, or cancel | Customer Portal | Hosted Portal opened from `POST /api/billing/portal` |
| Receipts and invoices | Invoicing: subscription invoices are automatic | `GET /api/billing/invoices` lists recent invoices with View and PDF links; one-off invoices (for example a club paying by invoice) are sent from the Stripe Dashboard to the same customer |

Rules from the Stripe skills that this code follows:

- One Product per plan; monthly and yearly Prices belong to the same Product.
- Never send `payment_method_types`: Stripe chooses eligible payment methods
  from the Dashboard settings.
- No fulfillment from the Checkout return page. Access changes only when a
  signed webhook is handled.
- Always instantiate a Stripe client with its own key; the key is read from
  server env only.
- Use a restricted secret key (`rk_`), not a full-access `sk_` key.
- Pass `integration_identifier` on Checkout sessions (ends in 8 random
  letters) so checkout flows are easy to compare in the Dashboard.
- Never present webhooks as optional, and subscribe only to events the app
  acts on.

## 4. Catalog and environment variables

Prices are in `lib/billing/catalog.ts`; the setup script creates the same
products and prices in Stripe:

```bash
STRIPE_SECRET_KEY=rk_test_... npm run stripe:setup -- \
  --webhook-url https://zone2.fyi/api/billing/webhook
```

| Env var | Purpose |
| --- | --- |
| `STRIPE_SECRET_KEY` | Server-only Stripe key (`rk_test_...` for a sandbox, `rk_live_...` for live). |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for `/api/billing/webhook` (`whsec_...`). |
| `STRIPE_PRICE_PLUS_MONTHLY` | Price ID for Plus, $5 a month. |
| `STRIPE_PRICE_PLUS_YEARLY` | Price ID for Plus, $48 a year. |
| `STRIPE_PRICE_CLUBS_MONTHLY` | Price ID for Clubs, $4 a month. Leave unset until Clubs launches. |
| `STRIPE_PORTAL_CONFIGURATION_ID` | Optional Customer Portal configuration (`bpc_...`) if you do not use the default. |

Offers only appear in Settings when their Price ID is set. Keep the Price
variables unset until the Plus features below are gated and the public copy is
updated.

### Restricted key permissions

Create one restricted key per environment with only what this integration
calls:

- Customers: write (create and read).
- Checkout Sessions: write.
- Billing Portal Sessions: write.
- Subscriptions: read and write (read for webhooks, cancel on account delete).
- Invoices: read.
- Invoice Payments: read.
- Charges: read.
- Disputes: read.
- Radar Early Fraud Warnings: read.
- Products and Prices: read (the setup script also needs write; use a
  separate temporary key for setup if you prefer).

## 5. Architecture

```text
Settings → Plan & billing
  ├─ GET  /api/billing            plan, subscriptions, offers (Supabase only)
  ├─ GET  /api/billing/invoices   recent Stripe invoices for the customer
  ├─ POST /api/billing/checkout   Checkout Session URL (same-origin, signed in)
  └─ POST /api/billing/portal     Customer Portal URL (same-origin, signed in)

Stripe
  └─ POST /api/billing/webhook    signed events → sync subscription state
```

Code map:

| File | Job |
| --- | --- |
| `lib/billing/catalog.ts` | Client-safe plans, offers, prices, lookup keys. |
| `lib/billing/config.ts` | Server-only env readers and Price ID mapping. |
| `lib/billing/stripe.ts` | Fetch-based Stripe REST client (Vercel and Workers safe), API version `2026-12-16.endive`. |
| `lib/billing/signature.ts` | Web Crypto check of `Stripe-Signature` (300 s tolerance). |
| `lib/billing/entitlements.ts` | Access rules shared by server and Settings. |
| `lib/billing/store.ts` | Supabase PostgREST tables for customers, subscriptions, events. |
| `lib/billing/service.ts` | View loading, customer creation, Checkout, Portal, invoices, account-delete cancel. |
| `lib/billing/webhooks.ts` | Event routing and subscription sync. |
| `app/api/billing/*` | Route handlers. |
| `components/settings/billing-settings.tsx` | Settings → Plan & billing. |
| `supabase/migrations/20270103000000_billing.sql` | Tables with RLS on and no public policies. |
| `scripts/stripe-setup.mjs` | Idempotent catalog and webhook setup. |

Data kept in Supabase (no cards, no keys):

- `mytempo_billing_customers`: `account_id` → `stripe_customer_id`.
- `mytempo_billing_subscriptions`: one row per Stripe subscription with plan,
  price, interval, status, period end, and cancel-at-period-end flag.
- `mytempo_billing_events`: a short audit row for each handled webhook event.

Entitlements: `active`, `trialing`, and `past_due` grant the plan (the last
shows a payment warning). `unpaid`, `canceled`, `paused`, and incomplete
checkouts do not.

## 6. Webhook events

`checkout.session.completed`, `checkout.session.async_payment_succeeded`,
`checkout.session.async_payment_failed`, `customer.subscription.created`,
`.updated`, `.deleted`, `.paused`, `.resumed`, `invoice.paid`,
`invoice.payment_failed`, `invoice.payment_action_required`,
`charge.refunded`, `charge.dispute.created`,
`radar.early_fraud_warning.created`.

- Every subscription event re-fetches the subscription from Stripe, so
  repeated or out-of-order deliveries still store the current state.
- The account is found through the customer link; subscription metadata
  (`account_id`) is only a fallback for subscriptions created by hand in the
  Dashboard.
- Refund, dispute, and early-fraud events follow Stripe's documented object
  graph (PaymentIntent → paid InvoicePayments → Invoice →
  `parent.subscription_details.subscription`) and refresh that subscription;
  the event row keeps the risk signal for the operator to review in Stripe.
- Unknown accounts (for example a metadata fallback that matches no row) are
  recorded, not retried for days.

## 7. Stripe Tax and invoicing notes

- `automatic_tax` is **not** enabled on Checkout yet. Stripe Tax collects no
  tax until the account has a head office address and an active registration
  in the customer's jurisdiction. Turning it on without registrations gives no
  error and collects zero.
- Before enabling it: set the Tax Settings head office address, add
  registrations for each jurisdiction where you are registered (ask your tax
  advisor), pick the Product tax code for a digital service (candidate codes
  from Stripe's tax code list; confirm with your advisor), set `tax_behavior`
  on each Price (the setup script defaults to `exclusive`), then add
  `automatic_tax: { enabled: true }` to the Checkout Session in
  `lib/billing/service.ts` and test a sandbox checkout.
- Subscription renewals create Stripe invoices automatically and appear in
  Settings → Plan & billing. One-off invoices are created from the Stripe
  Dashboard for the same customer; no extra app code is required.

## 8. What stays free, and what Plus should gate

Keep the daily core free: Calendar, Activities, Fitness, Wellness, Tools,
race plan templates, workout builder and library, every connection, Messages,
Athlete Brain, notes, share links, offline snapshot, PWA, and Progress.

Plus candidates (same list given on 2026-12-27):

1. **Hosted AI** — AI Coach chat, Plan with AI, AI actions in Automation, and
   AI web search when zone2.fyi pays for the AI key. Athletes with their own
   key stay free.
2. **Background automation with the site closed** — Strava webhook and hourly
   cron. Rules while the app is open and "Check now" stay free.
3. **Activity file storage beyond a free allowance** — for example the last 10
   files free, more with Plus.
4. **Custom metrics** — saved formulas and the metrics page.
5. **Coming-soon power tools** — Deep research, Image gen, Email sender,
   Community plans.
6. **Cosmetics** — optional badge ring styles or profile flair.

Clubs stays a separate $4 a month add-on (rosters, shared sessions, club chat,
squad coach tools). Single-coach mode stays free for a few athletes.

**No feature is gated in this change.** Before a Plus Price ID is set in the
environment:

- Pick the first gate (recommended: hosted AI when the site pays for the key)
  and enforce it on the server in the AI routes; add the client hint.
- Decide whether current users are grandfathered.
- Update the public copy that promises "no subscription fee today, and every
  feature is included": `components/marketing/landing-page.tsx` (~line 143),
  `app/llms.txt/route.ts` (~line 81), `lib/content/comparisons.ts`
  (~lines 166, 198, 303), plus Privacy and Terms for billing data.

## 9. Launch checklist

1. Save `STRIPE_SECRET_KEY` (sandbox `rk_test_...` first) in Settings →
   Project settings → Secrets, then restart or continue in a new message.
2. Run `npm run stripe:setup -- --webhook-url https://zone2.fyi/api/billing/webhook`.
3. Run `supabase/migrations/20270103000000_billing.sql` in the Supabase SQL
   editor.
4. Activate the Customer Portal in Stripe Dashboard → Settings → Billing →
   Customer portal (sandbox and live are separate).
5. Add the printed env vars to Vercel (Production, Preview, Development) or
   Cloudflare, and set `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET` as
   project secrets.
6. Test in the sandbox: open Settings → Plan & billing, buy Plus with
   `4242 4242 4242 4242`, confirm the plan shows after the webhook, open
   Manage billing, list an invoice, cancel, and delete a test account with a
   live subscription to confirm the cancel runs first.
7. Gate the first Plus feature and update the public copy.
8. Switch to live keys, repeat steps 2 and 4 in live mode, and set the Price
   variables only when ready to sell.
