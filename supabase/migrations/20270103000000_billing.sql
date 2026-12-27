-- zone2.fyi billing: Stripe customer links, subscription state, and webhook events.
-- Run this once in the Supabase SQL editor after 20270102000000_activity_visibility_units.sql.
-- Safe to run again: existing rows are kept.
--
-- Stripe is the source of truth for payments and invoices. These tables keep
-- only the IDs and plan state the app needs to check paid features, show the
-- current plan in Settings, and list recent invoices through the Stripe API.
-- No card numbers, bank details, or Stripe secret keys are stored here.
--
-- Row Level Security is enabled with no public policies. Only the server's
-- service role key (SUPABASE_SERVICE_ROLE_KEY) can read or write these tables.

create table if not exists public.mytempo_billing_customers (
  account_id uuid primary key references public.mytempo_accounts(id) on delete cascade,
  stripe_customer_id text not null unique
    check (stripe_customer_id ~ '^cus_[A-Za-z0-9_]{3,120}$'),
  created_at timestamptz not null default now()
);

create table if not exists public.mytempo_billing_subscriptions (
  stripe_subscription_id text primary key
    check (stripe_subscription_id ~ '^sub_[A-Za-z0-9_]{3,120}$'),
  account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  stripe_customer_id text not null
    check (stripe_customer_id ~ '^cus_[A-Za-z0-9_]{3,120}$'),
  plan text not null check (plan in ('plus', 'clubs')),
  price_id text not null check (price_id ~ '^price_[A-Za-z0-9_]{3,120}$'),
  billing_interval text check (billing_interval in ('month', 'year')),
  status text not null check (status in (
    'active', 'trialing', 'past_due', 'unpaid', 'canceled',
    'incomplete', 'incomplete_expired', 'paused'
  )),
  cancel_at_period_end boolean not null default false,
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mytempo_billing_subscriptions_account_idx
  on public.mytempo_billing_subscriptions (account_id, updated_at desc);

create index if not exists mytempo_billing_subscriptions_customer_idx
  on public.mytempo_billing_subscriptions (stripe_customer_id);

create table if not exists public.mytempo_billing_events (
  id text primary key check (id ~ '^evt_[A-Za-z0-9_]{3,120}$'),
  type text not null check (char_length(type) between 1 and 120),
  account_id uuid references public.mytempo_accounts(id) on delete set null,
  stripe_subscription_id text,
  created_at timestamptz not null default now()
);

create index if not exists mytempo_billing_events_created_idx
  on public.mytempo_billing_events (created_at desc);

alter table public.mytempo_billing_customers enable row level security;
alter table public.mytempo_billing_subscriptions enable row level security;
alter table public.mytempo_billing_events enable row level security;

revoke all on public.mytempo_billing_customers from anon, authenticated;
revoke all on public.mytempo_billing_subscriptions from anon, authenticated;
revoke all on public.mytempo_billing_events from anon, authenticated;
