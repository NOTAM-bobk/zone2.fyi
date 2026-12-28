-- More athlete data saved with the account so it follows them to other devices.
-- Run this once in the Supabase SQL editor after 20270106000000_peer_comparison.sql.
-- Safe to run again: existing data is kept.
--
-- mytempo_account_data gains columns for gear, saved workouts, custom stream
-- zones, saved activities, dashboard layout, route overrides, the annual plan
-- draft, event-activity links, custom laps, activity layout, and an imported
-- .ics calendar. Custom heart-rate zones already live in the settings JSON.
-- Row Level Security is already enabled on mytempo_account_data with no
-- public policies; only the server's service role key reaches these columns.
--
-- This migration also adds an atomic counter for community plan copies so
-- two copies at the same time never lose a count.

alter table public.mytempo_account_data
  add column if not exists gear jsonb,
  add column if not exists workout_library jsonb,
  add column if not exists stream_zones jsonb,
  add column if not exists saved_activities jsonb,
  add column if not exists dashboard jsonb,
  add column if not exists route_overrides jsonb,
  add column if not exists annual_plan jsonb,
  add column if not exists event_links jsonb,
  add column if not exists custom_laps jsonb,
  add column if not exists activity_layout jsonb,
  add column if not exists imported_calendar jsonb;

create or replace function public.mytempo_increment_community_plan_copy(target_id uuid)
returns integer
language sql
security definer
set search_path = public
as $$
  update public.mytempo_community_plans
     set copy_count = copy_count + 1
   where id = target_id
     and status = 'published'
  returning copy_count;
$$;

revoke all on function public.mytempo_increment_community_plan_copy(uuid) from public, anon, authenticated;
grant execute on function public.mytempo_increment_community_plan_copy(uuid) to service_role;
