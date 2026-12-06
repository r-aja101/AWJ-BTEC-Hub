-- Minimal stand-ins for the Supabase pieces our migrations use, so every migration can be
-- replayed on a throwaway local Postgres (scripts/local-db/run.sh) without touching Supabase.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema extensions;
create schema auth;
create schema storage;
create schema cron;
create schema net;
create schema vault;
grant usage on schema public, auth, storage to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  encrypted_password text,
  raw_user_meta_data jsonb default '{}'::jsonb,
  raw_app_meta_data jsonb default '{}'::jsonb,
  email_confirmed_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
-- Tests sign in with: select set_config('request.jwt.claim.sub', '<uuid>', true)
create function auth.uid() returns uuid language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable
as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;

create table storage.buckets (
  id text primary key, name text, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now()
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text, owner uuid, metadata jsonb, created_at timestamptz default now(),
  unique (bucket_id, name)
);
alter table storage.objects enable row level security;
grant all on storage.objects, storage.buckets to anon, authenticated, service_role;
create function storage.foldername(name text) returns text[] language sql immutable
as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;

create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql
as $$ select 1::bigint $$;
create table cron.job (jobid bigserial, jobname text, schedule text, command text);

create function net.http_delete(url text, params jsonb default '{}'::jsonb, headers jsonb default '{}'::jsonb,
                                timeout_milliseconds integer default 5000) returns bigint language sql
as $$ select 1::bigint $$;
create function net.http_delete(url text, body jsonb, params jsonb, headers jsonb, timeout_milliseconds integer) returns bigint language sql
as $$ select 1::bigint $$;

create table vault.secrets (name text primary key, secret text);
create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(secret text, name text, description text default '') returns uuid language sql
as $$ insert into vault.secrets values (name, secret) on conflict (name) do update set secret = excluded.secret returning gen_random_uuid() $$;
create function vault.update_secret(id uuid, secret text, name text default null, description text default null) returns void language sql
as $$ update vault.secrets set secret = $2 where name = $3 $$;

create publication supabase_realtime;
