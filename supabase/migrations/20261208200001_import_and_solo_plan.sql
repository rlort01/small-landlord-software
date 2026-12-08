-- Imports from other tools, and the Solo plan for owners with 1 to 3 doors.

-- ---------------------------------------------------------------------------
-- Leases imported mid-term: rent before this month was billed elsewhere.
-- ---------------------------------------------------------------------------
alter table public.leases
  add column billing_start_date date
    check (billing_start_date is null or extract(day from billing_start_date) = 1);

comment on column public.leases.billing_start_date is
  'Imported leases only: first month SkipPM charges rent. The deposit and any balance owed are booked as opening balances.';

-- ---------------------------------------------------------------------------
-- Solo plan: $9/month for up to 3 doors (Robert, 2026-12-08). Billed like the others.
-- ---------------------------------------------------------------------------
alter table public.workspaces drop constraint if exists workspaces_plan_check;
alter table public.workspaces
  add constraint workspaces_plan_check check (plan in ('solo', 'starter', 'growth', 'portfolio'));

create or replace function public.plan_door_limit(p_plan text) returns integer
language sql immutable as $$
  select case p_plan when 'solo' then 3 when 'starter' then 10 when 'growth' then 25 when 'portfolio' then 50 end
$$;
