-- Add Concept2 Logbook as a wearable provider in the synced wearable tables.
-- Run this once after 20270110000000_wearables.sql.

alter table public.mytempo_wearable_activities
  drop constraint if exists mytempo_wearable_activities_provider_check;
alter table public.mytempo_wearable_activities
  add constraint mytempo_wearable_activities_provider_check
  check (provider in ('polar', 'suunto', 'withings', 'oura', 'whoop', 'concept2'));

alter table public.mytempo_wearable_wellness
  drop constraint if exists mytempo_wearable_wellness_provider_check;
alter table public.mytempo_wearable_wellness
  add constraint mytempo_wearable_wellness_provider_check
  check (provider in ('polar', 'suunto', 'withings', 'oura', 'whoop', 'concept2'));

alter table public.mytempo_wearable_sync
  drop constraint if exists mytempo_wearable_sync_provider_check;
alter table public.mytempo_wearable_sync
  add constraint mytempo_wearable_sync_provider_check
  check (provider in ('polar', 'suunto', 'withings', 'oura', 'whoop', 'concept2'));
