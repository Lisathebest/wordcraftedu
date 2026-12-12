-- Feedback is submitted by a narrow function. App users never receive access
-- to the stored rows; the project owner can read them in Supabase Table Editor.
create table if not exists public.feedback_submissions (
  id uuid primary key,
  created_at timestamptz not null default now(),
  user_id uuid references auth.users(id) on delete set null,
  visitor_id uuid,
  message text not null check (char_length(btrim(message)) between 1 and 3000),
  contact text check (contact is null or char_length(contact) <= 254),
  language text not null check (language in ('en', 'zh')),
  page_path text not null check (page_path in ('/', '/zh'))
);

create index if not exists feedback_submissions_created_at_idx
  on public.feedback_submissions (created_at desc);
alter table public.feedback_submissions enable row level security;
revoke all on table public.feedback_submissions from public, anon, authenticated;
comment on table public.feedback_submissions is 'Private website feedback. The project owner reads it in Table Editor; app users can only submit through submit_feedback.';
comment on column public.feedback_submissions.id is 'Client-generated random submission ID; reusing it safely retries a submission without adding another row.';
comment on column public.feedback_submissions.created_at is 'Server timestamp; daily limits use UTC.';
comment on column public.feedback_submissions.user_id is 'Supabase-authenticated teacher, if signed in. Derived from auth.uid(), never a trusted client field.';
comment on column public.feedback_submissions.visitor_id is 'Random guest identifier used only for submission limits; no IP address is stored.';
comment on column public.feedback_submissions.message is 'Feedback or requested word lists, up to 3000 characters.';
comment on column public.feedback_submissions.contact is 'Optional contact details supplied by the sender.';
comment on column public.feedback_submissions.language is 'Form language: en or zh.';
comment on column public.feedback_submissions.page_path is 'Submission page: / or /zh. Query strings and classroom links are not stored.';

create or replace function public.submit_feedback(
  p_submission_id uuid,
  p_message text,
  p_contact text,
  p_language text,
  p_page_path text,
  p_visitor_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  teacher_id uuid := auth.uid();
  day_start timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  submitted_count bigint;
  total_count bigint;
begin
  if p_submission_id is null or p_message is null
    or char_length(btrim(p_message)) not between 1 and 3000
    or (p_contact is not null and char_length(p_contact) > 254)
    or p_language is null or p_language not in ('en', 'zh')
    or p_page_path is null or p_page_path not in ('/', '/zh')
    or (teacher_id is null and p_visitor_id is null) then
    raise exception using errcode = '22023', message = 'invalid_feedback';
  end if;

  -- Serialize the cap check across visitors and deployments. A retry keeps its
  -- submission ID and succeeds without creating another row or using quota.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wordcraft-feedback-quota', 0));
  -- Return only the same success boolean, never the existing row. This also
  -- handles a guest retry whose first response (and Set-Cookie) was lost.
  if exists (select 1 from public.feedback_submissions where id = p_submission_id) then
    return true;
  end if;

  select count(*), count(*) filter (where
    (teacher_id is not null and user_id = teacher_id)
    or (teacher_id is null and user_id is null and visitor_id = p_visitor_id))
    into total_count, submitted_count
    from public.feedback_submissions where created_at >= day_start;
  if total_count >= 200 or submitted_count >= 5 then
    raise exception using errcode = 'P0001', message = 'feedback_rate_limited';
  end if;

  insert into public.feedback_submissions (id, user_id, visitor_id, message, contact, language, page_path)
    values (p_submission_id, teacher_id, case when teacher_id is null then p_visitor_id else null end,
      btrim(p_message), nullif(btrim(p_contact), ''), p_language, p_page_path);
  return true;
end;
$$;
revoke all on function public.submit_feedback(uuid, text, text, text, text, uuid) from public;
grant execute on function public.submit_feedback(uuid, text, text, text, text, uuid) to anon, authenticated;
