-- Peer comparison: optional height band for athletes who joined.
-- Run this once in the Supabase SQL editor after 20270106000000_peer_comparison.sql.
-- Safe to run again: existing rows keep a null height band until the athlete
-- sets a height and refreshes their times.
--
-- The height band comes from the athlete's height in centimetres. It is one
-- more optional group key next to age band and gender; groups still need at
-- least 5 athletes before any numbers show, and only aggregate numbers leave
-- the server.
--
-- Row Level Security stays enabled with no public policies.

alter table public.mytempo_peer_bests
  add column if not exists height_band text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'mytempo_peer_bests_height_band_check'
      and conrelid = 'public.mytempo_peer_bests'::regclass
  ) then
    alter table public.mytempo_peer_bests
      add constraint mytempo_peer_bests_height_band_check
      check (
        height_band is null
        or height_band in ('under160', '160-169', '170-179', '180-189', '190plus')
      );
  end if;
end $$;

create index if not exists mytempo_peer_bests_height_group_idx
  on public.mytempo_peer_bests (sport, distance_id, season, season_key, age_band, gender, height_band);
