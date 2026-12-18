-- Bug reports and feature requests: Claude triages each one, then SkipPM staff
-- review it in /admin/feedback. Submitters can follow their own items' status.
-- Additive only (no drops), so it can be applied live without a prompt.

-- SkipPM staff (people who review feedback). Rows are added by hand.
create table public.app_staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.app_staff enable row level security;
grant all on public.app_staff to service_role;

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.app_staff where user_id = auth.uid());
$$;
revoke all on function public.is_staff() from public, anon;
grant execute on function public.is_staff() to authenticated;

-- Workflow and Claude's triage on each item. 'idea' is shown as "Feature request".
alter table public.feedback
  add column status text not null default 'new'
    check (status in ('new', 'triaged', 'approved', 'needs_info', 'declined', 'duplicate', 'done')),
  add column priority text check (priority in ('urgent', 'high', 'medium', 'low')),
  add column triage jsonb,
  add column triage_error text check (char_length(triage_error) <= 1000),
  add column triage_attempts int not null default 0,
  add column triaged_at timestamptz,
  add column duplicate_of uuid references public.feedback(id) on delete set null,
  add column staff_note text check (char_length(staff_note) <= 5000),
  add column reply text check (char_length(reply) <= 5000),
  add column reviewed_at timestamptz,
  add column reviewed_by uuid references auth.users(id) on delete set null,
  add column replied_at timestamptz,
  add column alerted_at timestamptz;

-- The app picks the id up front so it can start triage without reading the row back.
grant insert (id) on public.feedback to authenticated;

-- Staff read everything and record their decision; nobody else reads the table directly.
create policy feedback_staff_read on public.feedback for select to authenticated
  using (public.is_staff());
create policy feedback_staff_review on public.feedback for update to authenticated
  using (public.is_staff()) with check (public.is_staff());
grant select on public.feedback to authenticated;
grant update (status, staff_note, reply, duplicate_of, reviewed_at, reviewed_by, replied_at)
  on public.feedback to authenticated;

-- A submitter's own items, without Claude's notes or staff notes.
create or replace function public.my_feedback()
returns table (id uuid, kind text, message text, status text, reply text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select f.id, f.kind, f.message, f.status, f.reply, f.created_at
  from public.feedback f
  where f.user_id = auth.uid()
  order by f.created_at desc
  limit 50;
$$;
revoke all on function public.my_feedback() from public, anon;
grant execute on function public.my_feedback() to authenticated;

create index feedback_status_idx on public.feedback (status, created_at desc);
create index feedback_user_idx on public.feedback (user_id, created_at desc);
