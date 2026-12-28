-- Peer comparison: best times at standard distances for athletes who chose
-- to join, grouped by age band and gender.
-- Run this once in the Supabase SQL editor after 20270105000000_community_plans.sql.
-- Safe to run again: existing rows are kept.
--
-- Only aggregate numbers ever leave the server. Queries select time_seconds
-- for one group and the app returns a group median, the group size, and the
-- share of athletes slower than the viewer, and only when the group has at
-- least 5 athletes. Names, activities, account ids, and individual times of
-- other athletes are never returned.
--
-- Athletes join only when they turn on peer comparison in onboarding or in
-- Settings. Turning it off deletes their rows; deleting the account removes
-- them through the foreign key.
--
-- Row Level Security is enabled with no public policies. Only the server's
-- service role key (SUPABASE_SERVICE_ROLE_KEY) can read or write this table.

create table if not exists public.mytempo_peer_bests (
  account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  sport text not null check (sport in ('run', 'ride', 'swim')),
  distance_id text not null check (char_length(distance_id) between 1 and 40),
  season text not null check (season in ('all', 'year', '90d')),
  season_key text not null check (char_length(season_key) between 1 and 10),
  time_seconds double precision not null check (time_seconds > 0 and time_seconds <= 172800),
  age_band text not null check (
    age_band in ('under20', '20-29', '30-39', '40-49', '50-59', '60-69', '70plus')
  ),
  gender text not null check (gender in ('woman', 'man', 'nonbinary')),
  updated_at timestamptz not null default now(),
  primary key (account_id, sport, distance_id, season)
);

create index if not exists mytempo_peer_bests_group_idx
  on public.mytempo_peer_bests (sport, distance_id, season, season_key, age_band, gender);

alter table public.mytempo_peer_bests enable row level security;

revoke all on public.mytempo_peer_bests from anon, authenticated;
