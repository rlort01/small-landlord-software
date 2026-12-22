-- Ledger and portfolio invariants. Runs inside one transaction that is rolled
-- back, so tests leave nothing behind. Each check raises on failure.
\set ON_ERROR_STOP 1
begin;

-- Helper: assert that a statement fails with a message matching a pattern.
create or replace function pg_temp.expect_error(p_sql text, p_pattern text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
    set constraints all immediate;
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
-- ---------------------------------------------------------------------------
-- Owner accounting: bills, bank accounts, P&L, account guards
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000001a1', 'acct-owner@example.com'),
  ('00000000-0000-0000-0000-0000000001b2', 'acct-stranger@example.com');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000001a1', true);
create temp table fx as select public.create_workspace('Books Test') as ws;

insert into public.entities (id, workspace_id, name) values
  ('11000000-0000-0000-0000-000000000001', (select ws from fx), 'Birch LLC');
insert into public.properties (id, workspace_id, entity_id, name, address_line1, city, state, postal_code) values
  ('21000000-0000-0000-0000-000000000001', (select ws from fx), '11000000-0000-0000-0000-000000000001', 'Birch', '1 Birch Rd', 'Austin', 'TX', '78701');
insert into public.vendors (id, workspace_id, name, trade, is_1099_eligible) values
  ('61000000-0000-0000-0000-000000000001', (select ws from fx), 'Ace Plumbing', 'Plumbing', true);

-- A second bank account with an opening balance.
insert into public.gl_accounts (workspace_id, entity_id, code, name, account_type, is_bank_account)
values ((select ws from fx), '11000000-0000-0000-0000-000000000001', '1020', 'Reserve savings', 'asset', true);
select public.post_journal_entry('11000000-0000-0000-0000-000000000001', '2026-01-01', 'opening_balance',
  '[{"account":"1020","debit_cents":500000},{"account":"opening_balance_equity","credit_cents":500000}]', 'Opening balance');

-- Rent income and a direct expense.
select public.post_journal_entry('11000000-0000-0000-0000-000000000001', '2026-02-01', 'payment',
  '[{"account":"cash_operating","debit_cents":200000,"property_id":"21000000-0000-0000-0000-000000000001"},
    {"account":"rent_income","credit_cents":200000,"property_id":"21000000-0000-0000-0000-000000000001"}]', 'Rent');
select public.post_journal_entry('11000000-0000-0000-0000-000000000001', '2026-02-05', 'expense',
  '[{"account":"insurance","debit_cents":30000,"property_id":"21000000-0000-0000-0000-000000000001"},
    {"account":"1020","credit_cents":30000,"property_id":"21000000-0000-0000-0000-000000000001"}]', 'Insurance');

-- A bill: expense now, accounts payable until paid.
insert into public.bills (id, workspace_id, entity_id, vendor_id, payee, bill_date, due_date, amount_cents, expense_account_id, property_id, journal_entry_id)
select '71000000-0000-0000-0000-000000000001', (select ws from fx), '11000000-0000-0000-0000-000000000001',
       '61000000-0000-0000-0000-000000000001', 'Ace Plumbing', '2026-02-10', '2026-03-10', 45000, a.id,
       '21000000-0000-0000-0000-000000000001',
       public.post_journal_entry('11000000-0000-0000-0000-000000000001', '2026-02-10', 'bill',
         '[{"account":"repairs","debit_cents":45000,"property_id":"21000000-0000-0000-0000-000000000001","vendor_id":"61000000-0000-0000-0000-000000000001"},
           {"account":"accounts_payable","credit_cents":45000,"vendor_id":"61000000-0000-0000-0000-000000000001"}]',
         'Ace Plumbing bill', '71000000-0000-0000-0000-000000000001', 'bill:71000000-0000-0000-0000-000000000001')
  from public.gl_accounts a
 where a.entity_id = '11000000-0000-0000-0000-000000000001' and a.system_key = 'repairs';
set constraints all immediate;
set constraints all deferred;

select pg_temp.assert_eq(
  (select balance_cents from public.gl_account_balances where entity_id = '11000000-0000-0000-0000-000000000001' and system_key = 'accounts_payable'),
  45000::bigint, 'open bill sits in accounts payable');
select pg_temp.assert_eq(
  (select count(*)::int from public.vendor_1099_totals where vendor_id = '61000000-0000-0000-0000-000000000001'),
  0, 'an unpaid bill is not a 1099 payment');

update public.bills set status = 'paid', paid_on = '2026-02-20', payment_entry_id =
  public.post_journal_entry('11000000-0000-0000-0000-000000000001', '2026-02-20', 'bill_payment',
    '[{"account":"accounts_payable","debit_cents":45000,"vendor_id":"61000000-0000-0000-0000-000000000001"},
      {"account":"cash_operating","credit_cents":45000}]',
    'Paid Ace Plumbing', '71000000-0000-0000-0000-000000000001', 'bill-payment:71000000-0000-0000-0000-000000000001')
 where id = '71000000-0000-0000-0000-000000000001';
set constraints all immediate;
set constraints all deferred;

select pg_temp.assert_eq(
  (select balance_cents from public.gl_account_balances where entity_id = '11000000-0000-0000-0000-000000000001' and system_key = 'accounts_payable'),
  0::bigint, 'paying the bill clears accounts payable');
select pg_temp.expect_error($q$ update public.bills set status = 'paid', paid_on = null where id = '71000000-0000-0000-0000-000000000001' $q$, 'bills_check');

-- Profit and loss.
select pg_temp.assert_eq(
  (select sum(case when account_type = 'income' then amount_cents else -amount_cents end)
     from public.profit_and_loss('11000000-0000-0000-0000-000000000001', '2026-01-01', '2026-12-31')),
  125000::numeric, 'net income = rent - insurance - repairs');
select pg_temp.assert_eq(
  (select count(*)::int from public.profit_and_loss('11000000-0000-0000-0000-000000000001', '2026-02-11', '2026-12-31')),
  0, 'P&L respects the date range');
select pg_temp.assert_eq(
  (select amount_cents from public.profit_and_loss('11000000-0000-0000-0000-000000000001', '2026-01-01', '2026-12-31')
    where code = '5900'),
  45000::bigint, 'repairs on the P&L');
select pg_temp.assert_eq(
  (select paid_cents from public.vendor_1099_totals where vendor_id = '61000000-0000-0000-0000-000000000001' and tax_year = 2026),
  45000::bigint, 'paid bill counts toward the vendor 1099 once');
select pg_temp.assert_eq(
  (select sum(debit_cents - credit_cents) from public.ledger_lines where entity_id = '11000000-0000-0000-0000-000000000001' and account_code = '1020'),
  470000::numeric, 'bank register for the reserve account');

-- Account guards.
select pg_temp.expect_error($q$ delete from public.gl_accounts where entity_id = '11000000-0000-0000-0000-000000000001' and system_key = 'utilities' $q$, 'cannot be deleted');
select pg_temp.expect_error($q$ delete from public.gl_accounts where entity_id = '11000000-0000-0000-0000-000000000001' and code = '1020' $q$, 'archive it instead');
insert into public.gl_accounts (workspace_id, entity_id, code, name, account_type)
values ((select ws from fx), '11000000-0000-0000-0000-000000000001', '6450', 'HOA dues', 'expense');
delete from public.gl_accounts where entity_id = '11000000-0000-0000-0000-000000000001' and code = '6450';
select pg_temp.assert_eq((select count(*)::int from public.gl_accounts where code = '6450'), 0, 'unused custom account can be deleted');

-- Vendors: W-9 details, delete only unused vendors.
update public.vendors set legal_name = 'Ace Plumbing LLC', tax_classification = 'llc', tin_last4 = '1234', w9_received_at = '2026-01-15'
 where id = '61000000-0000-0000-0000-000000000001';
select pg_temp.expect_error($q$ update public.vendors set tin_last4 = '12345678' where id = '61000000-0000-0000-0000-000000000001' $q$, 'tin_last4|too long|check');
select pg_temp.expect_error($q$ delete from public.vendors where id = '61000000-0000-0000-0000-000000000001' $q$, 'archive it instead');
insert into public.vendors (id, workspace_id, name) values ('61000000-0000-0000-0000-000000000002', (select ws from fx), 'Typo Vendor');
delete from public.vendors where id = '61000000-0000-0000-0000-000000000002';
select pg_temp.assert_eq((select count(*)::int from public.vendors where id = '61000000-0000-0000-0000-000000000002'), 0, 'unused vendor can be deleted');
update public.vendors set archived_at = now() where id = '61000000-0000-0000-0000-000000000001';
select pg_temp.assert_eq((select paid_cents from public.vendor_1099_totals where vendor_id = '61000000-0000-0000-0000-000000000001' and tax_year = 2026),
  45000::bigint, 'archived vendor still reports for 1099');
-- Undoing the payment in January takes it back out in the year it was undone.
select public.reverse_journal_entry((select payment_entry_id from public.bills where id = '71000000-0000-0000-0000-000000000001'), '2027-01-05');
select pg_temp.assert_eq((select sum(paid_cents)::bigint from public.vendor_1099_totals where vendor_id = '61000000-0000-0000-0000-000000000001'),
  0::bigint, 'reversed bill payment nets to zero');

-- Maintenance: owner request, costs as bill and expense, tenant access.
insert into public.units (id, workspace_id, property_id, label) values
  ('31000000-0000-0000-0000-000000000001', (select ws from fx), '21000000-0000-0000-0000-000000000001', 'Main');
insert into public.tenants (id, workspace_id, first_name, last_name, user_id) values
  ('41000000-0000-0000-0000-000000000001', (select ws from fx), 'Tia', 'Tenant', null);
insert into public.leases (id, workspace_id, unit_id, status, start_date, rent_cents) values
  ('51000000-0000-0000-0000-000000000001', (select ws from fx), '31000000-0000-0000-0000-000000000001', 'active', '2026-01-01', 200000);
insert into public.lease_tenants (lease_id, tenant_id, workspace_id, is_primary) values
  ('51000000-0000-0000-0000-000000000001', '41000000-0000-0000-0000-000000000001', (select ws from fx), true);

insert into public.maintenance_requests (id, workspace_id, property_id, unit_id, title, category, priority)
values ('81000000-0000-0000-0000-000000000001', (select ws from fx), '21000000-0000-0000-0000-000000000001',
        '31000000-0000-0000-0000-000000000001', 'Leaking kitchen faucet', 'plumbing', 'high');
select pg_temp.assert_eq((select entity_id from public.maintenance_requests where id = '81000000-0000-0000-0000-000000000001'),
  '11000000-0000-0000-0000-000000000001'::uuid, 'request picks up its owner from the property');
select pg_temp.expect_error($q$ update public.maintenance_requests set status = 'completed' where id = '81000000-0000-0000-0000-000000000001' $q$, 'maintenance_requests_check');
update public.maintenance_requests set status = 'completed', completed_on = '2026-02-12', vendor_id = '61000000-0000-0000-0000-000000000001'
 where id = '81000000-0000-0000-0000-000000000001';
update public.bills set maintenance_request_id = '81000000-0000-0000-0000-000000000001' where id = '71000000-0000-0000-0000-000000000001';
insert into public.maintenance_updates (workspace_id, request_id, body)
values ((select ws from fx), '81000000-0000-0000-0000-000000000001', 'Replaced cartridge.');
insert into public.maintenance_updates (workspace_id, request_id, body, visible_to_tenant)
values ((select ws from fx), '81000000-0000-0000-0000-000000000001', 'Owner-only note.', false);
select pg_temp.expect_error(format($q$
  insert into public.maintenance_requests (workspace_id, property_id, unit_id, title)
  values (%L, '21000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000099', 'Wrong unit') $q$, (select ws from fx)), 'foreign key|does not belong');

-- Tenant sees and opens requests only on their own lease.
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000001c3', 'tia@example.com');
update public.tenants set user_id = '00000000-0000-0000-0000-0000000001c3' where id = '41000000-0000-0000-0000-000000000001';
update public.maintenance_requests set lease_id = '51000000-0000-0000-0000-000000000001' where id = '81000000-0000-0000-0000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000001c3', true);
select pg_temp.assert_eq((select count(*)::int from public.maintenance_requests), 1, 'tenant sees their request');
select pg_temp.assert_eq((select count(*)::int from public.maintenance_updates), 1, 'tenant sees only tenant-visible updates');
insert into public.maintenance_requests (workspace_id, property_id, lease_id, title)
values ((select ws from fx), '21000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001', 'Smoke alarm chirping');
select pg_temp.assert_eq((select unit_id from public.maintenance_requests where title = 'Smoke alarm chirping'),
  '31000000-0000-0000-0000-000000000001'::uuid, 'tenant request is pinned to their unit');
select pg_temp.expect_error(format($q$
  insert into public.maintenance_requests (workspace_id, property_id, lease_id, title, vendor_id)
  values (%L, '21000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001', 'Pick my vendor', '61000000-0000-0000-0000-000000000001') $q$,
  (select ws from fx)), 'row-level security');
update public.maintenance_requests set status = 'canceled' where title = 'Smoke alarm chirping';
select pg_temp.assert_eq((select status from public.maintenance_requests where title = 'Smoke alarm chirping'), 'new', 'tenant cannot change a request');
select pg_temp.assert_eq((select count(*)::int from public.bills), 0, 'tenant sees no bills');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000001a1', true);

-- Strangers see nothing; nobody deletes bills.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000001b2', true);
select pg_temp.assert_eq((select count(*)::int from public.bills), 0, 'stranger sees no bills');
select pg_temp.assert_eq((select count(*)::int from public.ledger_lines), 0, 'stranger sees no ledger lines');
select pg_temp.assert_eq((select count(*)::int from public.maintenance_requests), 0, 'stranger sees no maintenance');
select pg_temp.assert_eq((select count(*)::int from public.profit_and_loss('11000000-0000-0000-0000-000000000001', '2026-01-01', '2026-12-31')), 0, 'stranger gets an empty P&L');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000001a1', true);
select pg_temp.expect_error($q$ delete from public.bills $q$, 'permission denied');

reset role;
rollback;
