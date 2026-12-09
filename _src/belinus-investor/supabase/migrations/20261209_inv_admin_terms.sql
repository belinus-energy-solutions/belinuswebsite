-- Use agreement of the admin (tenant) account: one row per admin and version, written by bel-inv (service role only).
create table if not exists public.inv_admin_terms (
  user_id uuid not null references auth.users(id) on delete cascade,
  version text not null,
  email text not null,
  accepted_at timestamptz not null default now(),
  signer_name text not null,
  signer_function text not null,
  ip text,
  user_agent text,
  text_sha256 text not null,
  primary key (user_id, version)
);
alter table public.inv_admin_terms enable row level security;
