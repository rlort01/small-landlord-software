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
  45000::bigint, 'bill counts toward the vendor 1099');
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

-- Strangers see nothing; nobody deletes bills.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000001b2', true);
select pg_temp.assert_eq((select count(*)::int from public.bills), 0, 'stranger sees no bills');
select pg_temp.assert_eq((select count(*)::int from public.ledger_lines), 0, 'stranger sees no ledger lines');
select pg_temp.assert_eq((select count(*)::int from public.profit_and_loss('11000000-0000-0000-0000-000000000001', '2026-01-01', '2026-12-31')), 0, 'stranger gets an empty P&L');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000001a1', true);
select pg_temp.expect_error($q$ delete from public.bills $q$, 'permission denied');

reset role;
rollback;
