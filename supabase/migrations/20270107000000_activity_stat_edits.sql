-- Hand-edited activity stats (distance, time, heart rate, elevation, power,
-- cadence, calories, load) for every activity source.
-- Run this once in the Supabase SQL editor after 20270103000000_activity_effort.sql.
-- Safe to run again: existing rows are kept.
--
-- One JSON object per account and activity, keyed like the app's activity
-- fields (for example {"distanceMeters": 10000, "averageHeartRate": 142}).
-- A missing key uses the provider value. The app validates every value.

alter table public.mytempo_activity_notes
  add column if not exists stat_edits jsonb
    check (stat_edits is null or jsonb_typeof(stat_edits) = 'object');

create index if not exists mytempo_activity_notes_stat_edits_idx
  on public.mytempo_activity_notes (account_id)
  where stat_edits is not null;
