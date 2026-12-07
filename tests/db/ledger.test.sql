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
-- Fixtures
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'owner@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'stranger@example.com'),
  ('00000000-0000-0000-0000-0000000000c3', 'tenant@example.com');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
create temp table fx as select public.create_workspace('Robert Rentals') as ws;
grant select on fx to authenticated;

insert into public.entities (id, workspace_id, name, entity_type) values
  ('10000000-0000-0000-0000-000000000001', (select ws from fx), 'Maple LLC', 'llc'),
  ('10000000-0000-0000-0000-000000000002', (select ws from fx), 'Oak LLC', 'llc');

select pg_temp.assert_eq(
  (select count(*)::int from public.gl_accounts where entity_id = '10000000-0000-0000-0000-000000000001'),
  34, 'default chart of accounts seeded');

insert into public.properties (id, workspace_id, entity_id, name, address_line1, city, state, postal_code) values
  ('20000000-0000-0000-0000-000000000001', (select ws from fx), '10000000-0000-0000-0000-000000000001', '12 Maple St', '12 Maple St', 'Austin', 'TX', '78701'),
  ('20000000-0000-0000-0000-000000000002', (select ws from fx), '10000000-0000-0000-0000-000000000002', '9 Oak Ave', '9 Oak Ave', 'Austin', 'TX', '78702');

insert into public.units (id, workspace_id, property_id, label, market_rent_cents) values
  ('30000000-0000-0000-0000-000000000001', (select ws from fx), '20000000-0000-0000-0000-000000000001', 'A', 160000),
  ('30000000-0000-0000-0000-000000000002', (select ws from fx), '20000000-0000-0000-0000-000000000002', 'Main', 210000);

insert into public.tenants (id, workspace_id, first_name, last_name, email, user_id) values
  ('40000000-0000-0000-0000-000000000001', (select ws from fx), 'Dana', 'Lee', 'tenant@example.com', '00000000-0000-0000-0000-0000000000c3'),
  ('40000000-0000-0000-0000-000000000002', (select ws from fx), 'Sam', 'Ortiz', 'sam@example.com', null);

insert into public.leases (id, workspace_id, unit_id, status, start_date, rent_cents, deposit_cents, late_fee_type, late_fee_amount) values
  ('50000000-0000-0000-0000-000000000001', (select ws from fx), '30000000-0000-0000-0000-000000000001', 'active', '2026-01-01', 150000, 150000, 'flat', 7500),
  ('50000000-0000-0000-0000-000000000002', (select ws from fx), '30000000-0000-0000-0000-000000000002', 'active', '2026-01-01', 200000, 200000, 'flat', 7500);

insert into public.lease_tenants (lease_id, tenant_id, workspace_id, is_primary) values
  ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', (select ws from fx), true),
  ('50000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000002', (select ws from fx), true);

-- ---------------------------------------------------------------------------
-- Posting: deposit, rent, payment
-- ---------------------------------------------------------------------------
select public.post_journal_entry(
  '10000000-0000-0000-0000-000000000001', '2026-01-01', 'deposit_charge',
  '[{"account":"accounts_receivable","debit_cents":150000,"lease_id":"50000000-0000-0000-0000-000000000001","unit_id":"30000000-0000-0000-0000-000000000001","property_id":"20000000-0000-0000-0000-000000000001"},
    {"account":"security_deposits_held","credit_cents":150000,"lease_id":"50000000-0000-0000-0000-000000000001","property_id":"20000000-0000-0000-0000-000000000001"}]',
  'Security deposit');

select public.post_journal_entry(
  '10000000-0000-0000-0000-000000000001', '2026-01-01', 'rent_charge',
  '[{"account":"accounts_receivable","debit_cents":150000,"lease_id":"50000000-0000-0000-0000-000000000001","property_id":"20000000-0000-0000-0000-000000000001"},
    {"account":"rent_income","credit_cents":150000,"lease_id":"50000000-0000-0000-0000-000000000001","property_id":"20000000-0000-0000-0000-000000000001"}]',
  'January rent', null, 'rent:50000000-0000-0000-0000-000000000001:2026-01');

select public.post_journal_entry(
  '10000000-0000-0000-0000-000000000001', '2026-01-03', 'payment',
  '[{"account":"cash_operating","debit_cents":250000,"property_id":"20000000-0000-0000-0000-000000000001"},
    {"account":"accounts_receivable","credit_cents":250000,"lease_id":"50000000-0000-0000-0000-000000000001","property_id":"20000000-0000-0000-0000-000000000001"}]',
  'ACH payment');

set constraints all immediate;
set constraints all deferred;

select pg_temp.assert_eq(
  (select balance_due_cents from public.lease_balances where lease_id = '50000000-0000-0000-0000-000000000001'),
  50000::bigint, 'lease balance due after partial payment');
select pg_temp.assert_eq(
  (select deposit_held_cents from public.lease_balances where lease_id = '50000000-0000-0000-0000-000000000001'),
  150000::bigint, 'deposit held');
select pg_temp.assert_eq(
  (select balance_cents from public.lease_ledger where lease_id = '50000000-0000-0000-0000-000000000001'
    order by entry_date desc limit 1),
  50000::bigint, 'running balance on tenant ledger');
select pg_temp.assert_eq(
  (select balance_cents from public.gl_account_balances
    where entity_id = '10000000-0000-0000-0000-000000000001' and system_key = 'rent_income'),
  150000::bigint, 'rent income balance is positive on its normal side');
select pg_temp.assert_eq(
  (select amount_cents from public.schedule_e_summary
    where entity_id = '10000000-0000-0000-0000-000000000001' and tax_year = 2026 and schedule_e_line = 3),
  150000::bigint, 'Schedule E line 3 rents received');
select pg_temp.assert_eq(
  (select sum(debit_cents) - sum(credit_cents) from public.journal_lines
    where entity_id = '10000000-0000-0000-0000-000000000001'),
  0::numeric, 'trial balance nets to zero');
select pg_temp.assert_eq(
  (select balance_due_cents from public.rent_roll where unit_id = '30000000-0000-0000-0000-000000000001'),
  50000::bigint, 'rent roll shows balance due');

-- Idempotency: same key returns the same entry and posts nothing.
select pg_temp.assert_eq(
  public.post_journal_entry(
    '10000000-0000-0000-0000-000000000001', '2026-01-01', 'rent_charge',
    '[{"account":"accounts_receivable","debit_cents":150000},{"account":"rent_income","credit_cents":150000}]',
    'January rent again', null, 'rent:50000000-0000-0000-0000-000000000001:2026-01'),
  (select id from public.journal_entries where idempotency_key = 'rent:50000000-0000-0000-0000-000000000001:2026-01'),
  'idempotent rent posting');
select pg_temp.assert_eq(
  (select count(*)::int from public.journal_entries where source_type = 'rent_charge'),
  1, 'no duplicate rent charge');

-- ---------------------------------------------------------------------------
-- Invariants
-- ---------------------------------------------------------------------------
select pg_temp.expect_error($q$
  select public.post_journal_entry('10000000-0000-0000-0000-000000000001', '2026-02-01', 'adjustment',
    '[{"account":"cash_operating","debit_cents":100},{"account":"rent_income","credit_cents":99}]')
$q$, 'out of balance');

select pg_temp.expect_error($q$
  select public.post_journal_entry('10000000-0000-0000-0000-000000000001', '2026-02-01', 'adjustment',
    '[{"account":"cash_operating","debit_cents":100}]')
$q$, 'at least two lines');

select pg_temp.expect_error($q$
  select public.post_journal_entry('10000000-0000-0000-0000-000000000001', '2026-02-01', 'adjustment',
    '[{"account":"cash_operating","debit_cents":100,"credit_cents":100},{"account":"rent_income","credit_cents":0,"debit_cents":0}]')
$q$, 'check constraint');

select pg_temp.expect_error($q$
  select public.post_journal_entry('10000000-0000-0000-0000-000000000001', '2026-02-01', 'adjustment',
    '[{"account":"cash_operating","debit_cents":-100},{"account":"rent_income","credit_cents":-100}]')
$q$, 'check constraint');

select pg_temp.expect_error($q$
  select public.post_journal_entry('10000000-0000-0000-0000-000000000001', '2026-02-01', 'adjustment',
    '[{"account":"no_such_account","debit_cents":100},{"account":"rent_income","credit_cents":100}]')
$q$, 'Unknown GL account');

-- A line may not use another entity's GL account.
select pg_temp.expect_error($q$
  select public.post_journal_entry('10000000-0000-0000-0000-000000000001', '2026-02-01', 'adjustment',
    format('[{"gl_account_id":"%s","debit_cents":100},{"account":"rent_income","credit_cents":100}]',
      (select id from public.gl_accounts where entity_id = '10000000-0000-0000-0000-000000000002' and system_key = 'cash_operating'))::jsonb)
$q$, 'foreign key');

-- A line may not tag a lease or property owned by another entity.
select pg_temp.expect_error($q$
  select public.post_journal_entry('10000000-0000-0000-0000-000000000001', '2026-02-01', 'rent_charge',
    '[{"account":"accounts_receivable","debit_cents":100,"lease_id":"50000000-0000-0000-0000-000000000002"},{"account":"rent_income","credit_cents":100}]')
$q$, 'does not belong');
select pg_temp.expect_error($q$
  select public.post_journal_entry('10000000-0000-0000-0000-000000000001', '2026-02-01', 'expense',
    '[{"account":"repairs","debit_cents":100,"property_id":"20000000-0000-0000-0000-000000000002"},{"account":"cash_operating","credit_cents":100}]')
$q$, 'does not belong');

-- Posted records are immutable.
select pg_temp.expect_error($q$ update public.journal_lines set debit_cents = debit_cents + 1 where debit_cents > 0 $q$, 'immutable');
select pg_temp.expect_error($q$ delete from public.journal_entries $q$, 'immutable');
select pg_temp.expect_error($q$ delete from public.journal_lines $q$, 'immutable');

-- System accounts keep their key and type.
select pg_temp.expect_error($q$
  update public.gl_accounts set account_type = 'expense' where system_key = 'rent_income'
$q$, 'System account');

-- ---------------------------------------------------------------------------
-- Reversals and closed periods
-- ---------------------------------------------------------------------------
create temp table rev as
select public.post_journal_entry('10000000-0000-0000-0000-000000000001', '2026-02-10', 'expense',
  '[{"account":"repairs","debit_cents":32000,"property_id":"20000000-0000-0000-0000-000000000001"},{"account":"cash_operating","credit_cents":32000}]',
  'Plumber') as entry_id;

select public.reverse_journal_entry((select entry_id from rev), '2026-02-11', 'Entered twice');
set constraints all immediate;
set constraints all deferred;

select pg_temp.assert_eq(
  (select balance_cents from public.gl_account_balances
    where entity_id = '10000000-0000-0000-0000-000000000001' and system_key = 'repairs'),
  0::bigint, 'reversal nets the expense to zero');

select pg_temp.expect_error(
  format('select public.reverse_journal_entry(%L, %L)', (select entry_id from rev), '2026-02-12'),
  'duplicate key');

select pg_temp.expect_error(
  format('select public.reverse_journal_entry(%L, %L)', (select entry_id from rev), '2026-02-01'),
  'before the original');

update public.entities set books_closed_through = '2026-01-31' where id = '10000000-0000-0000-0000-000000000001';
select pg_temp.expect_error($q$
  select public.post_journal_entry('10000000-0000-0000-0000-000000000001', '2026-01-15', 'adjustment',
    '[{"account":"cash_operating","debit_cents":100},{"account":"other_income","credit_cents":100}]')
$q$, 'closed through');
update public.entities set books_closed_through = null where id = '10000000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- Plan door limits and active leases
-- ---------------------------------------------------------------------------
insert into public.units (workspace_id, property_id, label)
select (select ws from fx), '20000000-0000-0000-0000-000000000001', 'U' || g from generate_series(1, 8) g;  -- 10 doors total
select pg_temp.expect_error(format($q$
  insert into public.units (workspace_id, property_id, label) values (%L, '20000000-0000-0000-0000-000000000001', 'U11')
$q$, (select ws from fx)), 'Door limit');

select pg_temp.expect_error(format($q$
  insert into public.leases (workspace_id, unit_id, status, start_date, rent_cents)
  values (%L, '30000000-0000-0000-0000-000000000001', 'active', '2026-06-01', 100000)
$q$, (select ws from fx)), 'leases_one_active_per_unit');

-- ---------------------------------------------------------------------------
-- Removing units: delete mistakes, archive units with history
-- ---------------------------------------------------------------------------
select pg_temp.expect_error($q$ delete from public.units where id = '30000000-0000-0000-0000-000000000001' $q$, 'archive it instead');
select pg_temp.expect_error($q$ update public.units set archived_at = now() where id = '30000000-0000-0000-0000-000000000001' $q$, 'active lease');
delete from public.units where property_id = '20000000-0000-0000-0000-000000000001' and label = 'U8';
select pg_temp.assert_eq((select count(*)::int from public.units where label = 'U8'), 0, 'unit added by mistake is deleted');
update public.units set archived_at = now() where property_id = '20000000-0000-0000-0000-000000000001' and label = 'U7';
select pg_temp.assert_eq((select count(*)::int from public.rent_roll where unit_label = 'U7'), 0, 'archived unit leaves the rent roll');
select pg_temp.expect_error(format($q$
  insert into public.leases (workspace_id, unit_id, start_date, rent_cents)
  select %L, id, '2026-06-01', 100000 from public.units where label = 'U7'
$q$, (select ws from fx)), 'Unit is archived');
-- Entities: delete mistakes (with their unused properties), archive the rest.
select pg_temp.expect_error($q$ delete from public.entities where id = '10000000-0000-0000-0000-000000000001' $q$, 'archive it instead');
select pg_temp.expect_error($q$ update public.entities set archived_at = now() where id = '10000000-0000-0000-0000-000000000001' $q$, 'active leases');
insert into public.entities (id, workspace_id, name) values ('10000000-0000-0000-0000-00000000000e', (select ws from fx), 'Mistake LLC');
insert into public.properties (id, workspace_id, entity_id, name, address_line1, city, state, postal_code) values
  ('20000000-0000-0000-0000-00000000000e', (select ws from fx), '10000000-0000-0000-0000-00000000000e', 'Oops', '1 Oops Rd', 'Austin', 'TX', '78701');
insert into public.units (workspace_id, property_id, label) values ((select ws from fx), '20000000-0000-0000-0000-00000000000e', 'M1');
delete from public.entities where id = '10000000-0000-0000-0000-00000000000e';
select pg_temp.assert_eq((select count(*)::int from public.properties where id = '20000000-0000-0000-0000-00000000000e'), 0, 'deleting an unused entity removes its properties');
select pg_temp.assert_eq((select count(*)::int from public.units where label = 'M1'), 0, 'deleting an unused entity removes its units');

insert into public.entities (id, workspace_id, name) values ('10000000-0000-0000-0000-00000000000f', (select ws from fx), 'Pine LLC');
insert into public.properties (id, workspace_id, entity_id, name, address_line1, city, state, postal_code) values
  ('20000000-0000-0000-0000-00000000000f', (select ws from fx), '10000000-0000-0000-0000-00000000000f', 'Pine', '1 Pine Rd', 'Austin', 'TX', '78701');
insert into public.units (id, workspace_id, property_id, label) values
  ('30000000-0000-0000-0000-00000000000f', (select ws from fx), '20000000-0000-0000-0000-00000000000f', 'P1');
insert into public.leases (workspace_id, unit_id, status, start_date, rent_cents)
  values ((select ws from fx), '30000000-0000-0000-0000-00000000000f', 'ended', '2025-01-01', 100000);
select pg_temp.expect_error($q$ delete from public.entities where id = '10000000-0000-0000-0000-00000000000f' $q$, 'archive it instead');
update public.entities set archived_at = now() where id = '10000000-0000-0000-0000-00000000000f';
select pg_temp.assert_eq((select archived_at is not null from public.units where id = '30000000-0000-0000-0000-00000000000f'), true, 'archiving an entity archives its units');
select pg_temp.assert_eq((select count(*)::int from public.rent_roll where entity_id = '10000000-0000-0000-0000-00000000000f'), 0, 'archived entity leaves the rent roll');
update public.entities set archived_at = null where id = '10000000-0000-0000-0000-00000000000f';
select pg_temp.assert_eq((select count(*)::int from public.rent_roll where entity_id = '10000000-0000-0000-0000-00000000000f'), 1, 'restoring an entity restores its units');
update public.entities set archived_at = now() where id = '10000000-0000-0000-0000-00000000000f';
-- Archived and deleted units free up doors under the plan limit.
insert into public.units (workspace_id, property_id, label)
select (select ws from fx), '20000000-0000-0000-0000-000000000001', 'U' || g from generate_series(11, 12) g;
select pg_temp.expect_error($q$ update public.units set archived_at = null where label = 'U7' $q$, 'Door limit');

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
set local role authenticated;

-- Owner sees their data.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
select pg_temp.assert_eq((select count(*)::int from public.properties where archived_at is null), 2, 'owner sees properties');
select pg_temp.assert_eq((select count(*)::int from public.workspace_members), 1, 'owner sees membership without policy recursion');
select pg_temp.assert_eq((select count(*)::int from public.workspaces), 1, 'owner sees workspace');
update public.workspaces set name = 'Renamed' where id = (select ws from fx);
select pg_temp.assert_eq((select name from public.workspaces), 'Renamed', 'owner can rename workspace');
delete from public.units where label = 'U12';
select pg_temp.assert_eq((select count(*)::int from public.units where label = 'U12'), 0, 'owner can delete a unit with no history');
insert into public.entities (id, workspace_id, name) values ('10000000-0000-0000-0000-0000000000dd', (select ws from fx), 'Typo LLC');
delete from public.entities where id = '10000000-0000-0000-0000-0000000000dd';
select pg_temp.assert_eq((select count(*)::int from public.entities where id = '10000000-0000-0000-0000-0000000000dd'), 0, 'owner can delete an unused entity');
update public.entities set archived_at = null where id = '10000000-0000-0000-0000-00000000000f';
select pg_temp.assert_eq((select count(*)::int from public.units where id = '30000000-0000-0000-0000-00000000000f' and archived_at is null), 1, 'owner can restore an entity');
update public.entities set archived_at = now() where id = '10000000-0000-0000-0000-00000000000f';
select pg_temp.expect_error($q$ delete from public.units where id = '30000000-0000-0000-0000-000000000001' $q$, 'archive it instead');
select pg_temp.assert_eq((select count(*)::int > 0 from public.journal_lines), true, 'owner sees ledger');

-- Creating an entity as a signed-in owner seeds its chart of accounts.
insert into public.entities (workspace_id, name) values ((select ws from fx), 'Birch LLC');
select pg_temp.assert_eq(
  (select count(*)::int from public.gl_accounts a join public.entities e on e.id = a.entity_id where e.name = 'Birch LLC'),
  34, 'chart seeded for an entity created through the API');

-- The ledger is append-only through the API.
select pg_temp.expect_error($q$ update public.journal_lines set memo = 'x' $q$, 'permission denied');

-- Internal functions are not callable over the API.
select pg_temp.expect_error($q$ select public.seed_chart_of_accounts('10000000-0000-0000-0000-000000000001') $q$, 'permission denied');

-- A stranger sees nothing and cannot post.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
select pg_temp.assert_eq((select count(*)::int from public.workspaces), 0, 'stranger sees no workspaces');
select pg_temp.assert_eq((select count(*)::int from public.workspace_members), 0, 'stranger sees no members');
select pg_temp.expect_error(format($q$
  insert into public.workspace_members (workspace_id, user_id) values (%L, '00000000-0000-0000-0000-0000000000b2')
$q$, (select ws from fx)), 'row-level security');
select pg_temp.assert_eq((select count(*)::int from public.journal_lines), 0, 'stranger sees no ledger');
select pg_temp.assert_eq((select count(*)::int from public.gl_account_balances), 0, 'stranger sees no balances');
select pg_temp.expect_error($q$
  select public.post_journal_entry('10000000-0000-0000-0000-000000000001', '2026-03-01', 'adjustment',
    '[{"account":"cash_operating","debit_cents":100},{"account":"other_income","credit_cents":100}]')
$q$, 'not found');

-- The tenant sees only their own lease and its receivable / deposit lines.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c3', true);
select pg_temp.assert_eq((select count(*)::int from public.leases), 1, 'tenant sees one lease');
select pg_temp.assert_eq((select count(*)::int from public.properties), 0, 'tenant does not see properties table');
select pg_temp.assert_eq(
  (select count(*)::int from public.journal_lines where lease_id <> '50000000-0000-0000-0000-000000000001'),
  0, 'tenant sees no other lease lines');
select pg_temp.assert_eq(
  (select count(*)::int from public.journal_lines where private.gl_account_system_key(gl_account_id) = 'rent_income'),
  0, 'tenant cannot see income lines');
select pg_temp.assert_eq(
  (select balance_cents from public.lease_ledger where lease_id = '50000000-0000-0000-0000-000000000001'
    order by entry_date desc limit 1),
  50000::bigint, 'tenant sees own running balance');

reset role;
set local role anon;
select pg_temp.expect_error($q$ select count(*) from public.properties $q$, 'permission denied');
select pg_temp.expect_error($q$ select count(*) from public.rent_roll $q$, 'permission denied');
select pg_temp.expect_error($q$ select private.is_workspace_member('00000000-0000-0000-0000-000000000000') $q$, 'permission denied');
select pg_temp.expect_error($q$ select public.post_journal_entry('10000000-0000-0000-0000-000000000001', '2026-03-01', 'adjustment', '[]') $q$, 'permission denied');
reset role;
rollback;
