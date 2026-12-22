-- December 2026 recommendations: trials that end, a free one-door plan, rent
-- changes and holdover, itemized deposit settlements, autopay, a cash-basis
-- Schedule E, time zones, notification settings and error alerts.

-- ---------------------------------------------------------------------------
-- Plans and subscriptions
-- ---------------------------------------------------------------------------
alter table public.workspaces drop constraint if exists workspaces_plan_check;
alter table public.workspaces
  add constraint workspaces_plan_check check (plan in ('free', 'solo', 'starter', 'growth', 'portfolio'));

create or replace function public.plan_door_limit(p_plan text) returns integer
language sql immutable set search_path = public as $$
  select case p_plan when 'free' then 1 when 'solo' then 3 when 'starter' then 10 when 'growth' then 25 when 'portfolio' then 50 end
$$;

alter table public.workspaces drop constraint if exists workspaces_subscription_status_check;
alter table public.workspaces
  add constraint workspaces_subscription_status_check
  check (subscription_status in ('trialing', 'active', 'past_due', 'unpaid', 'canceled', 'incomplete'));

alter table public.workspaces
  add column cancel_at_period_end boolean not null default false,
  add column time_zone text not null default 'America/New_York'
    check (time_zone in ('America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix',
                         'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu'));

create or replace function public.guard_workspace_billing() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' and (
       new.plan is distinct from old.plan or new.billing_mode is distinct from old.billing_mode
    or new.billing_interval is distinct from old.billing_interval
    or new.subscription_status is distinct from old.subscription_status
    or new.cancel_at_period_end is distinct from old.cancel_at_period_end
    or new.trial_ends_at is distinct from old.trial_ends_at or new.current_period_end is distinct from old.current_period_end
    or new.stripe_customer_id is distinct from old.stripe_customer_id
    or new.stripe_subscription_id is distinct from old.stripe_subscription_id) then
    raise exception 'Plan and billing details change through billing only' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

-- Whether an account may make changes. Test-mode accounts always may. A payment
-- that failed (past_due) gets Stripe's retry period before anything is blocked.
-- The app has the same rule in src/lib/billing.ts (isCurrent).
create or replace function private.workspace_is_current(p_workspace_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspaces w
     where w.id = p_workspace_id
       and (w.billing_mode = 'sandbox'
            or w.subscription_status in ('active', 'past_due')
            or (w.subscription_status = 'trialing' and w.trial_ends_at > now())))
$$;
revoke execute on function private.workspace_is_current(uuid) from public, anon;
grant execute on function private.workspace_is_current(uuid) to authenticated, service_role;

-- Every write policy asks this function, so an account whose trial or plan has
-- ended becomes read-only. Billing, tenants' own actions (paying rent, asking
-- for repairs) and the scheduled jobs don't go through it and keep working.
create or replace function private.is_workspace_writer(p_workspace_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select private.workspace_is_current(p_workspace_id) and exists (
    select 1 from public.workspace_members
     where workspace_id = p_workspace_id and user_id = auth.uid()
       and role in ('owner', 'admin', 'bookkeeper'))
$$;

-- ---------------------------------------------------------------------------
-- Dates in each account's own time zone
-- ---------------------------------------------------------------------------
create or replace function private.business_today(p_workspace_id uuid) returns date
language sql stable security definer set search_path = '' as $$
  select (now() at time zone coalesce((select time_zone from public.workspaces where id = p_workspace_id), 'America/New_York'))::date
$$;
revoke execute on function private.business_today(uuid) from public, anon;
grant execute on function private.business_today(uuid) to authenticated, service_role;

-- Same as before, except it posts on the account's own date.
create or replace function public.settle_payment(p_payment_id uuid, p_provider_ref text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  p public.payments%rowtype;
  v_entity uuid; v_property uuid; v_unit uuid; v_entry uuid; v_real_payouts boolean;
begin
  select * into p from public.payments where id = p_payment_id for update;
  if not found then raise exception 'Payment not found'; end if;
  if p.status = 'succeeded' then return p.journal_entry_id; end if;
  if p.status in ('failed', 'returned', 'canceled') then raise exception 'Payment is %', p.status; end if;

  select pr.entity_id, pr.id, u.id, en.stripe_payouts_ready into v_entity, v_property, v_unit, v_real_payouts
    from public.leases le join public.units u on u.id = le.unit_id join public.properties pr on pr.id = u.property_id
    join public.entities en on en.id = pr.entity_id
   where le.id = p.lease_id;

  if not private.is_service_role() then
    if p.provider <> 'sandbox'
       or v_real_payouts
       or (select billing_mode from public.workspaces where id = p.workspace_id) <> 'sandbox'
       or not (private.is_workspace_writer(p.workspace_id)
               or exists (select 1 from public.tenants t where t.id = p.tenant_id and t.user_id = auth.uid())) then
      raise exception 'Not allowed to settle this payment' using errcode = 'insufficient_privilege';
    end if;
  end if;

  v_entry := public.post_journal_entry(
    v_entity, private.business_today(p.workspace_id), 'payment',
    jsonb_build_array(
      jsonb_build_object('account', 'payments_in_transit', 'debit_cents', p.amount_cents, 'property_id', v_property),
      jsonb_build_object('account', 'accounts_receivable', 'credit_cents', p.amount_cents,
                         'property_id', v_property, 'unit_id', v_unit, 'lease_id', p.lease_id, 'tenant_id', p.tenant_id)),
    upper(p.method) || ' payment (online)', p.id, 'payment:' || p.id);

  update public.payments
     set status = 'succeeded', settled_at = now(), journal_entry_id = v_entry,
         provider_ref = coalesce(p_provider_ref, provider_ref)
   where id = p.id;
  return v_entry;
end $$;

create or replace function public.fail_payment(p_payment_id uuid, p_reason text, p_status text default 'failed')
returns void
language plpgsql security definer set search_path = public as $$
declare p public.payments%rowtype;
begin
  select * into p from public.payments where id = p_payment_id for update;
  if not found then raise exception 'Payment not found'; end if;
  if not private.is_service_role() and not (p.provider = 'sandbox' and private.is_workspace_writer(p.workspace_id)) then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_status not in ('failed', 'returned', 'canceled') then raise exception 'Bad status'; end if;
  if p.status in ('failed', 'returned', 'canceled') then return; end if;
  -- A returned payment that was already posted is reversed in the ledger, never before its own date.
  if p.journal_entry_id is not null then
    perform public.reverse_journal_entry(
      p.journal_entry_id,
      greatest(private.business_today(p.workspace_id), (select entry_date from public.journal_entries where id = p.journal_entry_id)),
      'Payment ' || p_status || ': ' || coalesce(p_reason, ''));
  end if;
  update public.payments set status = p_status, failure_reason = p_reason where id = p.id;
end $$;

-- A tenant's own leases, now with the account's time zone. Adding a column means recreating it.
drop function public.my_leases();
create function public.my_leases()
returns table (
  lease_id uuid, workspace_id uuid, status text, start_date date, end_date date,
  rent_cents bigint, rent_due_day smallint, deposit_cents bigint,
  unit_label text, property_name text, address text, owner_name text,
  balance_due_cents bigint, deposit_held_cents bigint, payments_mode text, time_zone text
)
language sql stable security definer set search_path = public as $$
  select le.id, le.workspace_id, le.status, le.start_date, le.end_date,
         le.rent_cents, le.rent_due_day, le.deposit_cents,
         u.label, p.name,
         concat_ws(', ', p.address_line1, p.address_line2, p.city, p.state || ' ' || p.postal_code),
         e.name,
         coalesce((select sum(l.debit_cents - l.credit_cents) from public.journal_lines l
                    join public.gl_accounts a on a.id = l.gl_account_id
                   where l.lease_id = le.id and a.system_key = 'accounts_receivable'), 0)::bigint,
         coalesce((select sum(l.credit_cents - l.debit_cents) from public.journal_lines l
                    join public.gl_accounts a on a.id = l.gl_account_id
                   where l.lease_id = le.id and a.system_key = 'security_deposits_held'), 0)::bigint,
         w.billing_mode, w.time_zone
    from public.leases le
    join public.units u on u.id = le.unit_id
    join public.properties p on p.id = u.property_id
    join public.entities e on e.id = p.entity_id
    join public.workspaces w on w.id = le.workspace_id
   where le.status <> 'draft'
     and exists (select 1 from public.lease_tenants lt join public.tenants t on t.id = lt.tenant_id
                  where lt.lease_id = le.id and t.user_id = auth.uid())
$$;
revoke execute on function public.my_leases() from public, anon;
grant execute on function public.my_leases() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Leases: holdover, rent changes, late fee cap, last-month proration
-- ---------------------------------------------------------------------------
alter table public.leases
  -- What happens when a fixed-term lease passes its end date and nobody ended it.
  add column after_end text not null default 'month_to_month' check (after_end in ('month_to_month', 'stop')),
  add column prorate_last_month boolean not null default true,
  -- The most unpaid late fees may add up to; null for no cap.
  add column late_fee_cap_cents bigint check (late_fee_cap_cents > 0);

-- Leases already past their end date keep today's behavior, so nobody is billed for past months out of the blue.
update public.leases set after_end = 'stop' where end_date < private.business_today();

-- leases.rent_cents is always the rent today. Each change keeps the rent before
-- it, so earlier months can still be worked out. The daily job applies a change
-- when its month arrives.
create table public.lease_rent_changes (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null,
  lease_id          uuid not null,
  effective_month   date not null check (extract(day from effective_month) = 1),
  old_rent_cents    bigint not null check (old_rent_cents > 0),
  new_rent_cents    bigint not null check (new_rent_cents > 0),
  applied_at        timestamptz,
  created_by        uuid default auth.uid(),
  created_at        timestamptz not null default now(),
  unique (lease_id, effective_month),
  foreign key (lease_id, workspace_id) references public.leases (id, workspace_id) on delete cascade
);
alter table public.lease_rent_changes enable row level security;
create policy lease_rent_changes_select on public.lease_rent_changes for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy lease_rent_changes_insert on public.lease_rent_changes for insert to authenticated
  with check (private.is_workspace_writer(workspace_id) and applied_at is null);
-- Only a change that hasn't happened yet can be canceled.
create policy lease_rent_changes_delete on public.lease_rent_changes for delete to authenticated
  using (private.is_workspace_writer(workspace_id) and applied_at is null);
grant select, insert, delete on public.lease_rent_changes to authenticated;
grant select, insert, update, delete on public.lease_rent_changes to service_role;

create index if not exists lease_recurring_charges_lease_idx on public.lease_recurring_charges (lease_id);

-- The tenant ledger also says what a reversal undid and which entries were undone.
create or replace view public.lease_ledger
with (security_invoker = true) as
select
  l.lease_id,
  l.workspace_id,
  l.entity_id,
  e.id              as journal_entry_id,
  e.entry_date,
  e.source_type,
  coalesce(l.memo, e.memo) as description,
  l.debit_cents     as charge_cents,
  l.credit_cents    as payment_cents,
  sum(l.debit_cents - l.credit_cents) over (
    partition by l.lease_id order by e.entry_date, e.created_at, l.id
  )::bigint         as balance_cents,
  undone.source_type as reverses_source_type,
  exists (select 1 from public.journal_entries r where r.reverses_entry_id = e.id) as is_reversed,
  e.source_id,
  e.idempotency_key,
  e.created_at,
  l.id              as line_id
from public.journal_lines l
join public.journal_entries e on e.id = l.journal_entry_id
join public.gl_accounts a on a.id = l.gl_account_id
left join public.journal_entries undone on undone.id = e.reverses_entry_id
where a.system_key = 'accounts_receivable' and l.lease_id is not null;

-- Same as before, plus whether the entry was undone and what posted it.
create or replace view public.ledger_lines
with (security_invoker = true) as
select
  l.id,
  l.workspace_id,
  l.entity_id,
  e.id           as journal_entry_id,
  e.entry_date,
  e.source_type,
  e.memo         as entry_memo,
  coalesce(l.memo, e.memo) as description,
  a.id           as gl_account_id,
  a.code         as account_code,
  a.name         as account_name,
  a.account_type,
  a.is_bank_account,
  a.schedule_e_line,
  l.debit_cents,
  l.credit_cents,
  l.property_id,
  l.vendor_id,
  l.lease_id,
  e.reverses_entry_id,
  e.created_at,
  e.source_id,
  exists (select 1 from public.journal_entries r where r.reverses_entry_id = e.id) as is_reversed,
  e.idempotency_key
from public.journal_lines l
join public.journal_entries e on e.id = l.journal_entry_id
join public.gl_accounts a on a.id = l.gl_account_id;

-- ---------------------------------------------------------------------------
-- Deposit settlements: the itemized statement given to the tenant
-- ---------------------------------------------------------------------------
create table public.deposit_settlements (
  id                       uuid primary key default gen_random_uuid(),
  workspace_id             uuid not null,
  lease_id                 uuid not null,
  settled_on               date not null,
  deposit_cents            bigint not null check (deposit_cents > 0),
  -- The tenant's balance before settling: positive when they owed, negative for a credit.
  balance_before_cents     bigint not null,
  -- [{ "description": "...", "amount_cents": 0 }]
  deductions               jsonb not null default '[]' check (jsonb_typeof(deductions) = 'array'),
  refund_cents             bigint not null check (refund_cents >= 0),
  still_owed_cents         bigint not null check (still_owed_cents >= 0),
  forwarding_address       text,
  journal_entry_id         uuid references public.journal_entries (id),
  extra_charge_entry_id    uuid references public.journal_entries (id),
  voided_at                timestamptz,
  created_by               uuid default auth.uid(),
  created_at               timestamptz not null default now(),
  foreign key (lease_id, workspace_id) references public.leases (id, workspace_id) on delete cascade
);
create unique index deposit_settlements_one_per_lease on public.deposit_settlements (lease_id) where voided_at is null;
alter table public.deposit_settlements enable row level security;
create policy deposit_settlements_select on public.deposit_settlements for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy deposit_settlements_insert on public.deposit_settlements for insert to authenticated
  with check (private.is_workspace_writer(workspace_id));
create policy deposit_settlements_update on public.deposit_settlements for update to authenticated
  using (private.is_workspace_writer(workspace_id)) with check (private.is_workspace_writer(workspace_id));
grant select, insert on public.deposit_settlements to authenticated;
grant update (journal_entry_id, extra_charge_entry_id, voided_at) on public.deposit_settlements to authenticated;
grant select, insert, update, delete on public.deposit_settlements to service_role;

-- ---------------------------------------------------------------------------
-- Autopay. Only the server writes these rows: they decide who gets charged.
-- ---------------------------------------------------------------------------
create table public.autopay_enrollments (
  id                        uuid primary key default gen_random_uuid(),
  workspace_id              uuid not null,
  lease_id                  uuid not null,
  tenant_id                 uuid not null,
  method                    text not null check (method in ('ach', 'card')),
  provider                  text not null check (provider in ('sandbox', 'stripe')),
  -- The most the tenant agreed to have charged at once.
  max_cents                 bigint not null check (max_cents > 0),
  status                    text not null default 'pending' check (status in ('pending', 'active', 'canceled')),
  stripe_account_id         text,
  stripe_customer_id        text,
  stripe_payment_method_id  text,
  -- The wording the tenant agreed to, and when.
  consent_text              text not null,
  consented_at              timestamptz not null default now(),
  failures                  integer not null default 0,
  last_error                text,
  canceled_at               timestamptz,
  created_at                timestamptz not null default now(),
  foreign key (lease_id, workspace_id) references public.leases (id, workspace_id) on delete cascade,
  foreign key (tenant_id, workspace_id) references public.tenants (id, workspace_id) on delete cascade
);
create unique index autopay_one_active_per_lease on public.autopay_enrollments (lease_id) where status = 'active';
create index autopay_tenant_idx on public.autopay_enrollments (tenant_id);
alter table public.autopay_enrollments enable row level security;
create policy autopay_member_select on public.autopay_enrollments for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy autopay_tenant_select on public.autopay_enrollments for select to authenticated
  using (tenant_id in (select private.my_tenant_ids()));
grant select on public.autopay_enrollments to authenticated;
grant select, insert, update, delete on public.autopay_enrollments to service_role;

-- One autopay attempt per lease and rent period.
alter table public.payments add column autopay_key text unique;

-- ---------------------------------------------------------------------------
-- Notification settings, text messages, and error alerts
-- ---------------------------------------------------------------------------
create table public.notification_settings (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  email_mode   text not null default 'daily' check (email_mode in ('daily', 'each', 'off')),
  sms_phone    text check (sms_phone ~ '^\+1[0-9]{10}$'),
  sms_opt_in_at timestamptz,
  updated_at   timestamptz not null default now(),
  check (sms_opt_in_at is null or sms_phone is not null)
);
alter table public.notification_settings enable row level security;
create policy notification_settings_own on public.notification_settings for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update on public.notification_settings to authenticated;
grant select, insert, update, delete on public.notification_settings to service_role;

alter table public.notifications add column texted_at timestamptz;

create table public.app_errors (
  fingerprint  text primary key,
  message      text not null,
  path         text,
  occurrences  integer not null default 1,
  first_seen   timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  alerted_at   timestamptz
);
alter table public.app_errors enable row level security; -- no policies: server only
grant select, insert, update, delete on public.app_errors to service_role;

-- Counts an error and says whether to send an alert: the first time, then at most once a day.
create or replace function public.record_app_error(p_fingerprint text, p_message text, p_path text) returns boolean
language plpgsql security invoker set search_path = public as $$
declare v_alert boolean;
begin
  insert into public.app_errors as e (fingerprint, message, path) values (p_fingerprint, p_message, p_path)
  on conflict (fingerprint) do update set occurrences = e.occurrences + 1, last_seen = now(), message = excluded.message, path = excluded.path;
  update public.app_errors set alerted_at = now()
   where fingerprint = p_fingerprint and (alerted_at is null or alerted_at < now() - interval '1 day')
  returning true into v_alert;
  return coalesce(v_alert, false);
end $$;
revoke execute on function public.record_app_error(text, text, text) from public, anon, authenticated;
grant execute on function public.record_app_error(text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Schedule E on a cash basis: income when it's received, expenses when paid.
-- Same columns as schedule_e_summary.
--
--  * Charges to a tenant aren't income; what the tenant pays is. Payments cover
--    a deposit first, because a deposit held isn't income.
--  * A deposit applied to unpaid rent or damages is income when it's applied.
--  * Rent paid in advance is income when received.
--  * A bill counts when it's paid.
--  * Reversals follow the entry they undo.
-- ---------------------------------------------------------------------------
create or replace view public.schedule_e_cash
with (security_invoker = true) as
with entries as (
  select e.id, e.workspace_id, e.entity_id, e.entry_date, e.created_at, e.source_id,
         coalesce(undone.source_type, e.source_type) as kind
    from public.journal_entries e
    left join public.journal_entries undone on undone.id = e.reverses_entry_id
),
lines as (
  select l.*, e.entry_date, e.created_at as posted_at, e.source_id, e.kind, a.system_key, a.account_type, a.schedule_e_line,
         bool_or(a.system_key is not distinct from 'accounts_receivable') over (partition by l.journal_entry_id) as on_receivable
    from public.journal_lines l
    join entries e on e.id = l.journal_entry_id
    join public.gl_accounts a on a.id = l.gl_account_id
),
tenant_money as (
  select id, workspace_id, entity_id, property_id, lease_id, entry_date, posted_at,
         sum(case when kind in ('payment', 'deposit_refund', 'deposit_applied') then credit_cents - debit_cents else 0 end) over w as received,
         sum(case when kind = 'deposit_charge' then debit_cents - credit_cents else 0 end) over w as deposits
    from lines
   where system_key = 'accounts_receivable' and lease_id is not null
     and kind in ('payment', 'deposit_refund', 'deposit_applied', 'deposit_charge')
  window w as (partition by lease_id order by entry_date, posted_at, id)
),
rent_received as (
  select *, received - least(greatest(received, 0), greatest(deposits, 0)) as income from tenant_money
),
amounts as (
  select workspace_id, entity_id, property_id, entry_date, 3::smallint as schedule_e_line, 'income'::text as account_type,
         income - lag(income, 1, 0::numeric) over (partition by lease_id order by entry_date, posted_at, id) as amount
    from rent_received
  union all
  select workspace_id, entity_id, property_id, entry_date, schedule_e_line, account_type, (credit_cents - debit_cents)::numeric
    from lines
   where account_type = 'income' and schedule_e_line is not null
     and (not on_receivable or kind in ('deposit_refund', 'deposit_applied'))
  union all
  select workspace_id, entity_id, property_id, entry_date, schedule_e_line, account_type, (debit_cents - credit_cents)::numeric
    from lines
   where account_type = 'expense' and schedule_e_line is not null and kind <> 'bill'
  union all
  select l.workspace_id, l.entity_id, b.property_id, l.entry_date, a.schedule_e_line, a.account_type, (l.debit_cents - l.credit_cents)::numeric
    from lines l
    join public.bills b on b.id = l.source_id
    join public.gl_accounts a on a.id = b.expense_account_id
   where l.kind = 'bill_payment' and l.system_key = 'accounts_payable' and a.schedule_e_line is not null
)
select workspace_id, entity_id, property_id, extract(year from entry_date)::integer as tax_year,
       schedule_e_line, account_type, sum(amount)::bigint as amount_cents
  from amounts
 group by workspace_id, entity_id, property_id, extract(year from entry_date), schedule_e_line, account_type;
grant select on public.schedule_e_cash to authenticated, service_role;
