-- Per-section change times for account sync.
-- Run this once in the Supabase SQL editor after 20270107000000_account_data_sync.sql.
-- Safe to run again: existing data is kept.
--
-- mytempo_account_data.section_updated_at stores, for each synced section, the
-- server time it last changed, for example {"gear": "2026-12-28T10:00:00.000Z"}.
-- A browser sends the server time its edit was based on. If the section
-- changed on the server after that time, the save is refused and the browser
-- merges both copies, so the later edit wins instead of one device always
-- overwriting the other. A cleared section is saved as null with a newer
-- time, which acts as a tombstone: an older copy on another device cannot
-- bring the data back.
--
-- Rows saved before this migration have no section times yet; their existing
-- sections fall back to updated_at until each section is saved again.
-- Row Level Security is already enabled on mytempo_account_data with no
-- public policies; only the server's service role key reaches this column.

alter table public.mytempo_account_data
  add column if not exists section_updated_at jsonb not null default '{}'::jsonb;
