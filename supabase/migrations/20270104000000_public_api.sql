-- zone2.fyi public API: personal API keys and third-party OAuth apps.
-- Run this once in the Supabase SQL editor after 20270103000000_billing.sql.
-- Safe to run again: existing rows are kept.
--
-- Secrets are never stored in plain text. API keys, OAuth client secrets,
-- authorization codes, access tokens, and refresh tokens are stored only as
-- SHA-256 hashes. Deleting the zone2 account removes all of its rows through
-- the foreign keys.
--
-- Row Level Security is enabled with no public policies. Only the server's
-- service role key (SUPABASE_SERVICE_ROLE_KEY) can read or write these tables.

create table if not exists public.mytempo_api_keys (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  key_prefix text not null check (key_prefix ~ '^z2k_[A-Za-z0-9_-]{6,12}$'),
  key_hash text not null unique check (key_hash ~ '^[a-f0-9]{64}$'),
  scopes text not null default '' check (char_length(scopes) <= 400),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists mytempo_api_keys_account_idx
  on public.mytempo_api_keys (account_id, created_at desc);

create table if not exists public.mytempo_oauth_clients (
  id uuid primary key default gen_random_uuid(),
  client_id text not null unique check (client_id ~ '^z2c_[A-Za-z0-9_-]{16,64}$'),
  client_secret_hash text check (client_secret_hash is null or client_secret_hash ~ '^[a-f0-9]{64}$'),
  token_endpoint_auth_method text not null default 'client_secret_basic'
    check (token_endpoint_auth_method in ('client_secret_basic', 'client_secret_post', 'none')),
  name text not null check (char_length(name) between 1 and 80),
  description text not null default '' check (char_length(description) <= 400),
  homepage_url text not null default '' check (char_length(homepage_url) <= 300),
  redirect_uris jsonb not null
    check (jsonb_typeof(redirect_uris) = 'array' and jsonb_array_length(redirect_uris) between 1 and 10),
  created_at timestamptz not null default now()
);

create table if not exists public.mytempo_oauth_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique check (code_hash ~ '^[a-f0-9]{64}$'),
  client_id text not null references public.mytempo_oauth_clients(client_id) on delete cascade,
  account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  redirect_uri text not null check (char_length(redirect_uri) between 1 and 1000),
  scopes text not null check (char_length(scopes) <= 400),
  code_challenge text not null check (code_challenge ~ '^[A-Za-z0-9_-]{43,128}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists mytempo_oauth_codes_client_idx
  on public.mytempo_oauth_codes (client_id, created_at desc);

create table if not exists public.mytempo_oauth_tokens (
  id uuid primary key default gen_random_uuid(),
  client_id text not null references public.mytempo_oauth_clients(client_id) on delete cascade,
  account_id uuid not null references public.mytempo_accounts(id) on delete cascade,
  scopes text not null check (char_length(scopes) <= 400),
  access_token_hash text not null unique check (access_token_hash ~ '^[a-f0-9]{64}$'),
  refresh_token_hash text not null unique check (refresh_token_hash ~ '^[a-f0-9]{64}$'),
  access_expires_at timestamptz not null,
  refresh_expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists mytempo_oauth_tokens_account_idx
  on public.mytempo_oauth_tokens (account_id, created_at desc);

create index if not exists mytempo_oauth_tokens_client_idx
  on public.mytempo_oauth_tokens (account_id, client_id);

alter table public.mytempo_api_keys enable row level security;
alter table public.mytempo_oauth_clients enable row level security;
alter table public.mytempo_oauth_codes enable row level security;
alter table public.mytempo_oauth_tokens enable row level security;

revoke all on public.mytempo_api_keys from anon, authenticated;
revoke all on public.mytempo_oauth_clients from anon, authenticated;
revoke all on public.mytempo_oauth_codes from anon, authenticated;
revoke all on public.mytempo_oauth_tokens from anon, authenticated;
