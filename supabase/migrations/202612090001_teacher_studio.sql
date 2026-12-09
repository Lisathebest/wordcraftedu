-- One private library per teacher. The client supplies no trusted owner ID.
create table if not exists public.teacher_studios (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  words jsonb not null default '[]'::jsonb check (jsonb_typeof(words) = 'array'),
  folders jsonb not null default '[]'::jsonb check (jsonb_typeof(folders) = 'array'),
  revision integer not null default 1 check (revision > 0)
);

alter table public.teacher_studios enable row level security;
revoke all on table public.teacher_studios from anon, authenticated;
grant select, insert, update on table public.teacher_studios to authenticated;

drop policy if exists "teacher reads own studio" on public.teacher_studios;
create policy "teacher reads own studio" on public.teacher_studios
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "teacher creates own studio" on public.teacher_studios;
create policy "teacher creates own studio" on public.teacher_studios
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "teacher updates own studio" on public.teacher_studios;
create policy "teacher updates own studio" on public.teacher_studios
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
