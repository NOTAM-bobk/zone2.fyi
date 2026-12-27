-- Effort and fuel fields for Garmin-only activity edits.
-- Run this once in the Supabase SQL editor after 20261228000000_activity_notes.sql.
-- Safe to run again: existing rows are kept.
--
-- RPE is 1-10, feel is 1 (Strong) to 5 (Weak), and CHO values are whole grams.
-- intervals.icu activities keep these fields upstream; these columns are only
-- used when the account reads activities from Garmin.

alter table public.mytempo_activity_notes
  add column if not exists rpe integer
    check (rpe is null or rpe between 1 and 10),
  add column if not exists feel integer
    check (feel is null or feel between 1 and 5),
  add column if not exists carbs_used_grams integer
    check (carbs_used_grams is null or carbs_used_grams between 0 and 5000),
  add column if not exists carbs_ingested_grams integer
    check (carbs_ingested_grams is null or carbs_ingested_grams between 0 and 5000);
