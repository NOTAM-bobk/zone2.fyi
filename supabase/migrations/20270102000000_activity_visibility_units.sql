-- Save the athlete's display units with the public share snapshot.
-- Run this once in the Supabase SQL editor after 20270101000000_activity_visibility.sql.
-- Safe to run again: existing rows keep their current units.
--
-- The public shared activity page shows distances, pace, speed, and elevation
-- in these units ('metric' or 'imperial'). Nothing else changes.

alter table public.mytempo_activity_visibility
  add column if not exists units text not null default 'metric'
  check (units in ('metric', 'imperial'));
