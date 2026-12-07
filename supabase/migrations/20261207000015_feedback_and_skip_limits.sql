-- Beta tester feedback and a daily per-user cap on Skip (the AI assistant).

-- Feedback: anyone signed in can send it; only Motion staff (service role) read it.
create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  email text,
  kind text not null default 'idea' check (kind in ('bug', 'idea', 'question', 'praise')),
  message text not null check (char_length(message) between 1 and 5000),
  page text check (char_length(page) <= 500),
  user_agent text check (char_length(user_agent) <= 500),
  created_at timestamptz not null default now()
);
alter table public.feedback enable row level security;
create policy feedback_insert_own on public.feedback for insert to authenticated
  with check (user_id = auth.uid());
grant insert (kind, message, page, user_agent, email) on public.feedback to authenticated;
grant all on public.feedback to service_role;
create index feedback_created_idx on public.feedback (created_at desc);

-- Skip usage: one row per person per day. Only the RPC below writes it.
create table public.skip_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  questions int not null default 0,
  primary key (user_id, day)
);
alter table public.skip_usage enable row level security;
create policy skip_usage_read_own on public.skip_usage for select to authenticated
  using (user_id = auth.uid());
grant select on public.skip_usage to authenticated;
grant all on public.skip_usage to service_role;

-- Counts one question for the caller today and says whether it is within the cap.
create or replace function public.use_skip_question(daily_limit int)
returns table (allowed boolean, used int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  n int;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  insert into public.skip_usage as u (user_id, day, questions)
  values (me, (now() at time zone 'America/New_York')::date, 1)
  on conflict (user_id, day) do update
    set questions = u.questions + 1
    where u.questions < greatest(daily_limit, 0)
  returning u.questions into n;
  if n is null then
    select u.questions into n from public.skip_usage u
     where u.user_id = me and u.day = (now() at time zone 'America/New_York')::date;
    return query select false, coalesce(n, 0);
  else
    return query select true, n;
  end if;
end;
$$;
revoke all on function public.use_skip_question(int) from public, anon;
grant execute on function public.use_skip_question(int) to authenticated;
