-- Wahoo Cloud API link and imported workout summaries.
-- Run this once after 20261224000000_account_connections.sql.
--
-- mytempo_wahoo_links maps a Wahoo user id to a zone2 account so the webhook
-- can find whose activities to import. mytempo_wahoo_activities holds the
-- workout_summary records Wahoo sends to /api/wahoo/webhook; the primary key
-- skips duplicate deliveries. Only the server service role key can reach
-- these tables.

create table if not exists public.mytempo_wahoo_links (
  account_id uuid primary key references public.mytempo_accounts(id) on delete cascade,
  wahoo_user_id text not null unique check (wahoo_user_id ~ '^[0-9]{1,20}$'),
  created_at timestamptz not null default now()
);

create table if not exists public.mytempo_wahoo_activities (
  account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  wahoo_workout_id text not null check (wahoo_workout_id ~ '^[0-9]{1,32}$'),
  summary_id text,
  name text not null,
  sport_type_id integer,
  activity_type text not null,
  starts_at timestamptz,
  day_key date,
  time_zone text,
  duration_seconds numeric,
  elapsed_seconds numeric,
  distance_meters numeric,
  elevation_gain_meters numeric,
  average_heart_rate numeric,
  average_power numeric,
  average_speed_mps numeric,
  calories numeric,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (account_id, wahoo_workout_id)
);

create index if not exists mytempo_wahoo_activities_account_day_idx
  on public.mytempo_wahoo_activities (account_id, day_key);

alter table public.mytempo_wahoo_links enable row level security;
revoke all on public.mytempo_wahoo_links from anon, authenticated;

alter table public.mytempo_wahoo_activities enable row level security;
revoke all on public.mytempo_wahoo_activities from anon, authenticated;
