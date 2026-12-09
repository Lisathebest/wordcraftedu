-- Limits are shared by all deployments using this database. Adjust the two
-- values below as the project owner; never expose these tables to app users.
create schema if not exists wordcraft_private;
revoke all on schema wordcraft_private from public, anon, authenticated;

create table if not exists wordcraft_private.illustration_quota_settings (
  id boolean primary key default true check (id),
  per_teacher_daily integer not null check (per_teacher_daily >= 0),
  total_daily integer not null check (total_daily >= 0)
);
insert into wordcraft_private.illustration_quota_settings (id, per_teacher_daily, total_daily)
values (true, 20, 100) on conflict (id) do nothing;

create table if not exists wordcraft_private.illustration_quota_usage (
  quota_day date not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  request_count integer not null default 0 check (request_count >= 0),
  primary key (quota_day, user_id)
);
revoke all on wordcraft_private.illustration_quota_settings, wordcraft_private.illustration_quota_usage from public, anon, authenticated;

-- The single global lock serializes checks across users and server instances.
-- Called immediately before the paid provider; failed generation still counts.
create or replace function public.consume_illustration_quota()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  teacher_id uuid := auth.uid();
  today_utc date := (now() at time zone 'UTC')::date;
  teacher_used bigint;
  total_used bigint;
  teacher_limit integer;
  total_limit integer;
begin
  if teacher_id is null then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wordcraft-illustration-quota', 0));
  select per_teacher_daily, total_daily into teacher_limit, total_limit
    from wordcraft_private.illustration_quota_settings where id = true;
  if teacher_limit is null or total_limit is null then return false; end if;
  select coalesce(sum(request_count), 0), coalesce(sum(request_count) filter (where user_id = teacher_id), 0)
    into total_used, teacher_used from wordcraft_private.illustration_quota_usage where quota_day = today_utc;
  if teacher_used >= teacher_limit or total_used >= total_limit then return false; end if;
  insert into wordcraft_private.illustration_quota_usage (quota_day, user_id, request_count)
    values (today_utc, teacher_id, 1)
    on conflict (quota_day, user_id) do update set request_count = wordcraft_private.illustration_quota_usage.request_count + 1;
  delete from wordcraft_private.illustration_quota_usage where quota_day < today_utc - 60;
  return true;
end;
$$;
revoke all on function public.consume_illustration_quota() from public, anon;
grant execute on function public.consume_illustration_quota() to authenticated;

-- Separate allowance for importing existing images into Blob, so import
-- traffic cannot consume the paid-generation allowance or exhaust storage.
create table if not exists wordcraft_private.migration_quota_settings (
  id boolean primary key default true check (id),
  per_teacher_daily integer not null check (per_teacher_daily >= 0),
  total_daily integer not null check (total_daily >= 0)
);
insert into wordcraft_private.migration_quota_settings (id, per_teacher_daily, total_daily)
values (true, 100, 500) on conflict (id) do nothing;
create table if not exists wordcraft_private.migration_quota_usage (
  quota_day date not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  request_count integer not null default 0 check (request_count >= 0),
  primary key (quota_day, user_id)
);
revoke all on wordcraft_private.migration_quota_settings, wordcraft_private.migration_quota_usage from public, anon, authenticated;

create or replace function public.consume_illustration_migration_quota()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  teacher_id uuid := auth.uid();
  today_utc date := (now() at time zone 'UTC')::date;
  teacher_used bigint;
  total_used bigint;
  teacher_limit integer;
  total_limit integer;
begin
  if teacher_id is null then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wordcraft-migration-quota', 0));
  select per_teacher_daily, total_daily into teacher_limit, total_limit
    from wordcraft_private.migration_quota_settings where id = true;
  if teacher_limit is null or total_limit is null then return false; end if;
  select coalesce(sum(request_count), 0), coalesce(sum(request_count) filter (where user_id = teacher_id), 0)
    into total_used, teacher_used from wordcraft_private.migration_quota_usage where quota_day = today_utc;
  if teacher_used >= teacher_limit or total_used >= total_limit then return false; end if;
  insert into wordcraft_private.migration_quota_usage (quota_day, user_id, request_count)
    values (today_utc, teacher_id, 1)
    on conflict (quota_day, user_id) do update set request_count = wordcraft_private.migration_quota_usage.request_count + 1;
  delete from wordcraft_private.migration_quota_usage where quota_day < today_utc - 60;
  return true;
end;
$$;
revoke all on function public.consume_illustration_migration_quota() from public, anon;
grant execute on function public.consume_illustration_migration_quota() to authenticated;
