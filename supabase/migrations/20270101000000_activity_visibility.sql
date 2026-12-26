-- Per-activity visibility and public share links.
-- Run this once in the Supabase SQL editor after 20261231000000_activity_metrics.sql.
-- Safe to run again: existing rows are kept.
--
-- One row per account and activity. visibility controls who can see it:
--   'self'  only the athlete.
--   'coach' the athlete and their accepted coaches.
--   'link'  the athlete, their coaches, and anyone with the share link.
-- share_token is set only while visibility is 'link'. The public page reads
-- the summary columns below through the server, never through the browser.
-- No streams, notes, provider keys, or account IDs are exposed publicly.
--
-- Row Level Security is enabled with no public policies. Only the server's
-- service role key (SUPABASE_SERVICE_ROLE_KEY) can read or write this table.

create table if not exists public.mytempo_activity_visibility (
  account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  activity_id text not null check (char_length(activity_id) between 1 and 80),
  visibility text not null default 'coach' check (visibility in ('self', 'coach', 'link')),
  share_token text check (share_token is null or share_token ~ '^[a-f0-9]{32}$'),
  activity_name text not null default '' check (char_length(activity_name) <= 160),
  activity_date text not null default '' check (char_length(activity_date) <= 40),
  activity_type text not null default '' check (char_length(activity_type) <= 80),
  start_date_local text not null default '' check (char_length(start_date_local) <= 40),
  distance_meters double precision check (distance_meters is null or distance_meters >= 0),
  moving_time_seconds double precision check (moving_time_seconds is null or moving_time_seconds >= 0),
  elevation_gain_meters double precision check (elevation_gain_meters is null or elevation_gain_meters >= 0),
  average_heart_rate double precision check (average_heart_rate is null or average_heart_rate >= 0),
  average_watts double precision check (average_watts is null or average_watts >= 0),
  training_load double precision check (training_load is null or training_load >= 0),
  units text not null default 'metric' check (units in ('metric', 'imperial')),
  updated_at timestamptz not null default now(),
  primary key (account_id, activity_id)
);

create unique index if not exists mytempo_activity_visibility_token_idx
  on public.mytempo_activity_visibility (share_token)
  where share_token is not null;

alter table public.mytempo_activity_visibility enable row level security;

revoke all on public.mytempo_activity_visibility from anon, authenticated;
