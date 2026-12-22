-- Trials that end, the free plan, time zones, autopay, deposit settlements,
-- rent changes and the cash-basis Schedule E. Rolled back at the end.
\set ON_ERROR_STOP 1
begin;

create or replace function pg_temp.expect_error(p_sql text, p_pattern text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm !~* p_pattern then
      raise exception 'Expected error matching "%", got "%"', p_pattern, sqlerrm;
    end if;
    return;
  end;
  raise exception 'Expected error matching "%" but statement succeeded: %', p_pattern, p_sql;
end $$;

create or replace function pg_temp.assert_eq(p_actual anyelement, p_expected anyelement, p_label text) returns void
language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAILED %: expected %, got %', p_label, p_expected, p_actual;
  end if;
end $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000009a1', 'rec-owner@example.com'),
  ('00000000-0000-0000-0000-0000000009b2', 'rec-renter@example.com'),
  ('00000000-0000-0000-0000-0000000009c3', 'rec-stranger@example.com');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000009a1', true);
create temp table fx as select public.create_workspace('Rec Test') as ws;
insert into public.entities (id, workspace_id, name) values ('19000000-0000-0000-0000-000000000001', (select ws from fx), 'Rec LLC');
insert into public.properties (id, workspace_id, entity_id, name, address_line1, city, state, postal_code)
values ('29000000-0000-0000-0000-000000000001', (select ws from fx), '19000000-0000-0000-0000-000000000001', 'Rec', '1 Rec St', 'Austin', 'TX', '78701');
insert into public.units (id, workspace_id, property_id, label)
values ('39000000-0000-0000-0000-000000000001', (select ws from fx), '29000000-0000-0000-0000-000000000001', '1');
insert into public.tenants (id, workspace_id, first_name, last_name, email)
values ('49000000-0000-0000-0000-000000000001', (select ws from fx), 'Rec', 'Renter', 'rec-renter@example.com');
insert into public.leases (id, workspace_id, unit_id, status, start_date, rent_cents, deposit_cents)
values ('59000000-0000-0000-0000-000000000001', (select ws from fx), '39000000-0000-0000-0000-000000000001', 'active', '2025-11-01', 100000, 100000);
insert into public.lease_tenants (lease_id, tenant_id, workspace_id, is_primary)
values ('59000000-0000-0000-0000-000000000001', '49000000-0000-0000-0000-000000000001', (select ws from fx), true);

-- The free plan holds one door.
select public.sandbox_change_plan((select ws from fx), 'free', 'month');
select pg_temp.expect_error($$insert into public.units (workspace_id, property_id, label)
  values ((select ws from fx), '29000000-0000-0000-0000-000000000001', '2')$$, 'Door limit');
select public.sandbox_change_plan((select ws from fx), 'solo', 'month');

-- Time zones: from the list only, and the owner may change it.
update public.workspaces set time_zone = 'Pacific/Honolulu' where id = (select ws from fx);
select pg_temp.assert_eq(private.business_today((select ws from fx)), (now() at time zone 'Pacific/Honolulu')::date, 'today in the account zone');
select pg_temp.expect_error($$update public.workspaces set time_zone = 'Europe/Paris' where id = (select ws from fx)$$, 'time_zone');
select pg_temp.expect_error($$update public.workspaces set cancel_at_period_end = true where id = (select ws from fx)$$, 'through billing');

-- Cash basis. Accrual books $1,000 a month; cash follows the tenant's money.
-- 2025: deposit $1,000 and rent $1,000 are charged, and only $1,500 is paid,
-- so the deposit is covered first and $500 is rent.
create function pg_temp.post(p_date date, p_source text, p_lines text) returns uuid language sql as $$
  select public.post_journal_entry('19000000-0000-0000-0000-000000000001', p_date, p_source,
    replace(replace(p_lines, 'LEASE', '"lease_id":"59000000-0000-0000-0000-000000000001","property_id":"29000000-0000-0000-0000-000000000001"'),
            'PROP', '"property_id":"29000000-0000-0000-0000-000000000001"')::jsonb, 'x')
$$;
create function pg_temp.cash(p_year integer) returns bigint language sql as $$
  select coalesce(sum(amount_cents), 0)::bigint from public.schedule_e_cash
   where entity_id = '19000000-0000-0000-0000-000000000001' and tax_year = p_year and schedule_e_line = 3
$$;
select pg_temp.post('2025-11-01', 'deposit_charge', '[{"account":"accounts_receivable","debit_cents":100000,LEASE},{"account":"security_deposits_held","credit_cents":100000,LEASE}]');
select pg_temp.post('2025-11-01', 'rent_charge', '[{"account":"accounts_receivable","debit_cents":100000,LEASE},{"account":"rent_income","credit_cents":100000,LEASE}]');
select pg_temp.post('2025-11-05', 'payment', '[{"account":"cash_operating","debit_cents":150000,PROP},{"account":"accounts_receivable","credit_cents":150000,LEASE}]');
select pg_temp.assert_eq(pg_temp.cash(2025), 50000::bigint, 'cash rent after the deposit');
-- 2026: the rest arrives, plus $1,000 in advance.
create temp table late as select pg_temp.post('2026-01-04', 'payment', '[{"account":"cash_operating","debit_cents":150000,PROP},{"account":"accounts_receivable","credit_cents":150000,LEASE}]') as id;
select pg_temp.assert_eq(pg_temp.cash(2025), 50000::bigint, 'last year stays as it was');
select pg_temp.assert_eq(pg_temp.cash(2026), 150000::bigint, 'income when received');
-- Undoing the payment takes the income back out.
select public.reverse_journal_entry((select id from late), '2026-01-10', 'bounced');
select pg_temp.assert_eq(pg_temp.cash(2026), 0::bigint, 'a bounced payment is not income');
select pg_temp.assert_eq((select is_reversed from public.lease_ledger where journal_entry_id = (select id from late)), true, 'the ledger marks undone entries');
select pg_temp.assert_eq((select reverses_source_type from public.lease_ledger where source_type = 'reversal' and lease_id = '59000000-0000-0000-0000-000000000001'), 'payment', 'and what a reversal undid');

-- Rent changes: one per month, and only future ones can be removed.
insert into public.lease_rent_changes (id, workspace_id, lease_id, effective_month, old_rent_cents, new_rent_cents)
values ('69000000-0000-0000-0000-000000000001', (select ws from fx), '59000000-0000-0000-0000-000000000001', '2027-01-01', 100000, 110000);
select pg_temp.expect_error($$insert into public.lease_rent_changes (workspace_id, lease_id, effective_month, old_rent_cents, new_rent_cents)
  values ((select ws from fx), '59000000-0000-0000-0000-000000000001', '2027-02-15', 100000, 110000)$$, 'effective_month');

-- Only one deposit settlement at a time.
insert into public.deposit_settlements (id, workspace_id, lease_id, settled_on, deposit_cents, balance_before_cents, refund_cents, still_owed_cents)
values ('79000000-0000-0000-0000-000000000001', (select ws from fx), '59000000-0000-0000-0000-000000000001', '2026-12-01', 100000, 0, 100000, 0);
select pg_temp.expect_error($$insert into public.deposit_settlements (workspace_id, lease_id, settled_on, deposit_cents, balance_before_cents, refund_cents, still_owed_cents)
  values ((select ws from fx), '59000000-0000-0000-0000-000000000001', '2026-12-01', 100000, 0, 100000, 0)$$, 'duplicate key');
select pg_temp.expect_error($$update public.deposit_settlements set refund_cents = 5$$, 'permission denied');

-- Autopay: nobody signed in can write it, and only the owner and that tenant can see it.
select pg_temp.expect_error($$insert into public.autopay_enrollments (workspace_id, lease_id, tenant_id, method, provider, max_cents, consent_text)
  values ((select ws from fx), '59000000-0000-0000-0000-000000000001', '49000000-0000-0000-0000-000000000001', 'ach', 'sandbox', 1, 'x')$$, 'permission denied');
reset role;
insert into public.autopay_enrollments (workspace_id, lease_id, tenant_id, method, provider, max_cents, status, consent_text)
values ((select ws from fx), '59000000-0000-0000-0000-000000000001', '49000000-0000-0000-0000-000000000001', 'ach', 'sandbox', 200000, 'active', 'I agree');
select pg_temp.expect_error($$insert into public.autopay_enrollments (workspace_id, lease_id, tenant_id, method, provider, max_cents, status, consent_text)
  values ((select ws from fx), '59000000-0000-0000-0000-000000000001', '49000000-0000-0000-0000-000000000001', 'card', 'sandbox', 200000, 'active', 'I agree')$$, 'duplicate key');
set local role authenticated;
select pg_temp.assert_eq((select count(*) from public.autopay_enrollments), 1::bigint, 'owner sees autopay');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000009b2', true);
select public.claim_tenant_access();
select pg_temp.assert_eq((select count(*) from public.autopay_enrollments), 1::bigint, 'tenant sees their autopay');
select pg_temp.assert_eq((select time_zone from public.my_leases()), 'Pacific/Honolulu', 'tenant gets the time zone');
select pg_temp.assert_eq((select count(*) from public.deposit_settlements), 0::bigint, 'tenant cannot read settlements');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000009c3', true);
select pg_temp.assert_eq((select count(*) from public.autopay_enrollments), 0::bigint, 'strangers see no autopay');
select pg_temp.assert_eq((select count(*) from public.schedule_e_cash), 0::bigint, 'or cash-basis numbers');

-- Notification settings are personal.
insert into public.notification_settings (user_id, email_mode) values ('00000000-0000-0000-0000-0000000009c3', 'off');
select pg_temp.expect_error($$insert into public.notification_settings (user_id) values ('00000000-0000-0000-0000-0000000009a1')$$, 'row-level security');
select pg_temp.expect_error($$update public.notification_settings set sms_phone = '555'$$, 'sms_phone');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000009a1', true);
select pg_temp.assert_eq((select count(*) from public.notification_settings), 0::bigint, 'others cannot read them');
select pg_temp.expect_error($$select public.record_app_error('a', 'b', 'c')$$, 'permission denied');

-- A live account whose trial has ended is read-only until a plan is chosen.
reset role;
update public.workspaces set billing_mode = 'live', subscription_status = 'trialing', trial_ends_at = now() - interval '1 day' where id = (select ws from fx);
set local role authenticated;
select pg_temp.assert_eq((select count(*) from public.units), 1::bigint, 'records stay readable');
select pg_temp.expect_error($$insert into public.tenants (workspace_id, first_name, last_name) values ((select ws from fx), 'No', 'Way')$$, 'row-level security');
select pg_temp.expect_error($$select pg_temp.post('2026-12-01', 'rent_charge', '[{"account":"accounts_receivable","debit_cents":1,LEASE},{"account":"rent_income","credit_cents":1,LEASE}]')$$, '.');
reset role;
update public.workspaces set subscription_status = 'past_due' where id = (select ws from fx);
set local role authenticated;
insert into public.tenants (workspace_id, first_name, last_name) values ((select ws from fx), 'Grace', 'Period');

-- An error alerts once, then stays quiet for a day.
reset role;
set local role service_role;
select pg_temp.assert_eq(public.record_app_error('f1', 'm', 'p'), true, 'first time alerts');
select pg_temp.assert_eq(public.record_app_error('f1', 'm', 'p'), false, 'a repeat does not');
select pg_temp.assert_eq((select occurrences from public.app_errors where fingerprint = 'f1'), 2, 'repeats are counted');

reset role;
rollback;
\echo recommendations tests passed
