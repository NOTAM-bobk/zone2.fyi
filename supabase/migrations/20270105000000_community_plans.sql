-- Community training plans, private athlete plans, and plan reports.
-- Run this once in the Supabase SQL editor after 20270104000000_public_api.sql.
-- Safe to run again: existing rows are kept.
--
-- mytempo_training_plans holds an athlete's private plans in Planning. A copy
-- keeps the original community plan's id, title, and author for credit, and
-- later edits to the copy never touch the community plan.
--
-- mytempo_community_plans holds plans the owner chose to publish. Only rows
-- with status 'published' are readable by the public library and detail pages
-- through the server. Author display name is stored as a snapshot; owner
-- account ids never leave the server.
--
-- mytempo_community_plan_reports keeps simple flags for review. plan_ref is
-- text so demo plan ids can be reported too.
--
-- Row Level Security is enabled with no public policies. Only the server's
-- service role key (SUPABASE_SERVICE_ROLE_KEY) can read or write these tables.

create table if not exists public.mytempo_training_plans (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  description text not null default '' check (char_length(description) <= 1200),
  sport text not null check (sport in ('run', 'ride', 'swim', 'tri')),
  goal_type text not null check (goal_type in ('5k', '10k', 'half-marathon', 'marathon', 'ultra', 'cycling', 'triathlon', 'general')),
  weeks integer not null check (weeks between 1 and 52),
  sessions_per_week integer not null check (sessions_per_week between 1 and 14),
  level text not null check (level in ('beginner', 'intermediate', 'advanced')),
  tags text[] not null default '{}',
  structure jsonb not null,
  source_plan_id text check (source_plan_id is null or char_length(source_plan_id) <= 80),
  source_title text check (source_title is null or char_length(source_title) <= 160),
  source_author text check (source_author is null or char_length(source_author) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mytempo_training_plans_account_idx
  on public.mytempo_training_plans (account_id, updated_at desc);

create table if not exists public.mytempo_community_plans (
  id uuid primary key default gen_random_uuid(),
  owner_account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  source_private_plan_id uuid references public.mytempo_training_plans(id) on delete set null,
  status text not null default 'published' check (status in ('published', 'unpublished')),
  title text not null check (char_length(title) between 1 and 80),
  description text not null default '' check (char_length(description) <= 1200),
  sport text not null check (sport in ('run', 'ride', 'swim', 'tri')),
  goal_type text not null check (goal_type in ('5k', '10k', 'half-marathon', 'marathon', 'ultra', 'cycling', 'triathlon', 'general')),
  weeks integer not null check (weeks between 1 and 52),
  sessions_per_week integer not null check (sessions_per_week between 1 and 14),
  level text not null check (level in ('beginner', 'intermediate', 'advanced')),
  tags text[] not null default '{}',
  structure jsonb not null,
  author_name text not null default 'Zone2 athlete' check (char_length(author_name) <= 80),
  copy_count integer not null default 0 check (copy_count >= 0),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mytempo_community_plans_public_idx
  on public.mytempo_community_plans (status, published_at desc);

create index if not exists mytempo_community_plans_owner_idx
  on public.mytempo_community_plans (owner_account_id, updated_at desc);

create index if not exists mytempo_community_plans_source_idx
  on public.mytempo_community_plans (source_private_plan_id)
  where source_private_plan_id is not null;

create table if not exists public.mytempo_community_plan_reports (
  id uuid primary key default gen_random_uuid(),
  plan_ref text not null check (char_length(plan_ref) between 1 and 80),
  plan_title text not null default '' check (char_length(plan_title) <= 120),
  reason text not null check (reason in ('spam', 'inappropriate', 'other')),
  details text not null default '' check (char_length(details) <= 500),
  reporter_account_id uuid references public.mytempo_accounts(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists mytempo_community_plan_reports_plan_idx
  on public.mytempo_community_plan_reports (plan_ref, created_at desc);

alter table public.mytempo_training_plans enable row level security;
alter table public.mytempo_community_plans enable row level security;
alter table public.mytempo_community_plan_reports enable row level security;

revoke all on public.mytempo_training_plans from anon, authenticated;
revoke all on public.mytempo_community_plans from anon, authenticated;
revoke all on public.mytempo_community_plan_reports from anon, authenticated;
