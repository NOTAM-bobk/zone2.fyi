-- Polar, Suunto, Withings, Oura, and WHOOP synced workouts and wellness days.
-- Run this once after 20270109000000_wahoo.sql.
--
-- mytempo_wearable_activities holds one row per account, provider, and workout
-- (external id from the provider). mytempo_wearable_wellness holds one row per
-- account, provider, and local day. mytempo_wearable_sync holds the last sync
-- result for each account and provider. OAuth tokens stay encrypted in
-- mytempo_account_connections (the `wearables` field). Only the server
-- service role key can reach these tables.

create table if not exists public.mytempo_wearable_activities (
  account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  provider text not null check (provider in ('polar', 'suunto', 'withings', 'oura', 'whoop')),
  external_id text not null check (external_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name text not null,
  activity_type text not null,
  starts_at timestamptz,
  day_key date not null,
  duration_seconds numeric,
  elapsed_seconds numeric,
  distance_meters numeric,
  elevation_gain_meters numeric,
  average_heart_rate numeric,
  max_heart_rate numeric,
  average_power numeric,
  average_speed_mps numeric,
  calories numeric,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (account_id, provider, external_id)
);

create index if not exists mytempo_wearable_activities_account_day_idx
  on public.mytempo_wearable_activities (account_id, day_key);

create table if not exists public.mytempo_wearable_wellness (
  account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  provider text not null check (provider in ('polar', 'suunto', 'withings', 'oura', 'whoop')),
  day_key date not null,
  hrv numeric,
  resting_heart_rate numeric,
  sleep_seconds numeric,
  sleep_score numeric,
  steps integer,
  weight_kg numeric,
  body_fat_percent numeric,
  readiness numeric,
  body_temperature_deviation_c numeric,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (account_id, provider, day_key)
);

create index if not exists mytempo_wearable_wellness_account_day_idx
  on public.mytempo_wearable_wellness (account_id, day_key);

create table if not exists public.mytempo_wearable_sync (
  account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  provider text not null check (provider in ('polar', 'suunto', 'withings', 'oura', 'whoop')),
  last_synced_at timestamptz,
  last_attempt_at timestamptz,
  last_status text check (last_status in ('ok', 'error')),
  last_error text,
  activities_synced integer not null default 0,
  wellness_synced integer not null default 0,
  skipped_duplicates integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (account_id, provider)
);

alter table public.mytempo_wearable_activities enable row level security;
revoke all on public.mytempo_wearable_activities from anon, authenticated;

alter table public.mytempo_wearable_wellness enable row level security;
revoke all on public.mytempo_wearable_wellness from anon, authenticated;

alter table public.mytempo_wearable_sync enable row level security;
revoke all on public.mytempo_wearable_sync from anon, authenticated;
