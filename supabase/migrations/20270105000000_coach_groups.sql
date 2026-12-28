-- Coach groups (teams / coaching organisations), group members, and bulk
-- per-athlete settings set by a coach. RLS is on with no public policies; only
-- the server service role reads or writes these tables.

create table if not exists public.mytempo_coach_groups (
  id uuid primary key default gen_random_uuid(),
  owner_account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  default_coach_account_id uuid references public.mytempo_accounts(id) on delete set null,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mytempo_coach_groups_owner_idx
  on public.mytempo_coach_groups (owner_account_id, updated_at desc);

create table if not exists public.mytempo_coach_group_members (
  group_id uuid not null references public.mytempo_coach_groups(id) on delete cascade,
  athlete_account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (group_id, athlete_account_id)
);

create index if not exists mytempo_coach_group_members_athlete_idx
  on public.mytempo_coach_group_members (athlete_account_id, added_at desc);

create table if not exists public.mytempo_coach_athlete_settings (
  coach_account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  athlete_account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  custom_fields jsonb not null default '[]'::jsonb,
  zones jsonb not null default '{}'::jsonb,
  features jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (coach_account_id, athlete_account_id)
);

alter table public.mytempo_coach_groups enable row level security;
alter table public.mytempo_coach_group_members enable row level security;
alter table public.mytempo_coach_athlete_settings enable row level security;

revoke all on public.mytempo_coach_groups from anon, authenticated;
revoke all on public.mytempo_coach_group_members from anon, authenticated;
revoke all on public.mytempo_coach_athlete_settings from anon, authenticated;
