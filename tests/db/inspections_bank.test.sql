-- Inspections and bank feeds: constraints, cascades and row level security. Runs inside one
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
-- Inspections and bank feeds
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000016a1', 'insp-owner@example.com'),
  ('00000000-0000-0000-0000-0000000016b2', 'insp-stranger@example.com');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000016a1', true);
create temp table fx as select public.create_workspace('Inspect Test') as ws;

insert into public.entities (id, workspace_id, name) values
  ('16000000-0000-0000-0000-000000000001', (select ws from fx), 'Oak LLC');
insert into public.properties (id, workspace_id, entity_id, name, address_line1, city, state, postal_code) values
  ('16100000-0000-0000-0000-000000000001', (select ws from fx), '16000000-0000-0000-0000-000000000001', 'Oak', '1 Oak St', 'Austin', 'TX', '78701'),
  ('16100000-0000-0000-0000-000000000002', (select ws from fx), '16000000-0000-0000-0000-000000000001', 'Elm', '2 Elm St', 'Austin', 'TX', '78701');
insert into public.units (id, workspace_id, property_id, label, bedrooms, bathrooms) values
  ('16200000-0000-0000-0000-000000000001', (select ws from fx), '16100000-0000-0000-0000-000000000001', 'A', 2, 1);

-- Inspection with items and a photo.
insert into public.inspections (id, workspace_id, property_id, unit_id, kind) values
  ('16300000-0000-0000-0000-000000000001', (select ws from fx), '16100000-0000-0000-0000-000000000001', '16200000-0000-0000-0000-000000000001', 'move_in');
insert into public.inspection_items (id, workspace_id, inspection_id, area, item, sort_order) values
  ('16400000-0000-0000-0000-000000000001', (select ws from fx), '16300000-0000-0000-0000-000000000001', 'Kitchen', 'Sink', 10);
update public.inspection_items set condition = 'damaged', notes = 'Leaks' where id = '16400000-0000-0000-0000-000000000001';
select pg_temp.expect_error($$update public.inspection_items set condition = 'awful' where id = '16400000-0000-0000-0000-000000000001'$$, 'check constraint');
insert into public.inspection_photos (workspace_id, inspection_id, item_id, storage_path)
  select ws, '16300000-0000-0000-0000-000000000001', '16400000-0000-0000-0000-000000000001', ws || '/inspections/16300000-0000-0000-0000-000000000001/a.jpg' from fx;
select pg_temp.expect_error($$insert into public.inspection_photos (workspace_id, inspection_id, storage_path)
  select ws, '16300000-0000-0000-0000-000000000001', 'other/a.jpg' from fx$$, 'check constraint');
-- Unit must belong to the property.
select pg_temp.expect_error($$insert into public.inspections (workspace_id, property_id, unit_id) select ws, '16100000-0000-0000-0000-000000000002', '16200000-0000-0000-0000-000000000001' from fx$$, 'does not belong');
-- Completed needs a timestamp.
select pg_temp.expect_error($$update public.inspections set status = 'completed' where id = '16300000-0000-0000-0000-000000000001'$$, 'check constraint');
update public.inspections set status = 'completed', completed_at = now() where id = '16300000-0000-0000-0000-000000000001';

-- Bank feed on the operating account, two imported transactions, dedupe on external id.
insert into public.bank_feeds (id, workspace_id, entity_id, gl_account_id, name)
  select '16500000-0000-0000-0000-000000000001', (select ws from fx), entity_id, id, 'Checking'
    from public.gl_accounts where entity_id = '16000000-0000-0000-0000-000000000001' and system_key = 'cash_operating';
insert into public.bank_transactions (workspace_id, entity_id, feed_id, posted_on, amount_cents, description, external_id) values
  ((select ws from fx), '16000000-0000-0000-0000-000000000001', '16500000-0000-0000-0000-000000000001', '2026-12-01', -8412, 'HOME DEPOT', 'csv:1'),
  ((select ws from fx), '16000000-0000-0000-0000-000000000001', '16500000-0000-0000-0000-000000000001', '2026-12-02', 150000, 'RENT', 'csv:2');
select pg_temp.expect_error($$insert into public.bank_transactions (workspace_id, entity_id, feed_id, posted_on, amount_cents, description, external_id)
  select ws, '16000000-0000-0000-0000-000000000001', '16500000-0000-0000-0000-000000000001', '2026-12-01', -8412, 'HOME DEPOT', 'csv:1' from fx$$, 'duplicate key');
select pg_temp.expect_error($$update public.bank_transactions set status = 'matched' where external_id = 'csv:1'$$, 'check constraint');
-- Matching to a journal entry; one entry clears one transaction.
create temp table je as select public.post_journal_entry('16000000-0000-0000-0000-000000000001', '2026-12-01', 'expense',
  '[{"account":"repairs","debit_cents":8412},{"account":"cash_operating","credit_cents":8412}]', 'Supplies') as id;
update public.bank_transactions set status = 'matched', journal_entry_id = (select id from je) where external_id = 'csv:1';
select pg_temp.expect_error($$update public.bank_transactions set status = 'matched', journal_entry_id = (select id from je) where external_id = 'csv:2'$$, 'duplicate key');
insert into public.bank_reconciliations (workspace_id, entity_id, gl_account_id, statement_date, statement_balance_cents, book_balance_cents)
  select ws, '16000000-0000-0000-0000-000000000001', gl_account_id, '2026-12-31', 141588, -8412 from fx, public.bank_feeds where id = '16500000-0000-0000-0000-000000000001';
insert into public.plaid_items (workspace_id, entity_id, item_id, access_token_enc)
  select ws, '16000000-0000-0000-0000-000000000001', 'item-1', 'v1.x.y.z' from fx;

-- A stranger sees none of it.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000016b2', true);
select pg_temp.assert_eq((select count(*) from public.inspections), 0::bigint, 'stranger sees no inspections');
select pg_temp.assert_eq((select count(*) from public.inspection_items), 0::bigint, 'stranger sees no items');
select pg_temp.assert_eq((select count(*) from public.bank_transactions), 0::bigint, 'stranger sees no bank transactions');
select pg_temp.assert_eq((select count(*) from public.plaid_items), 0::bigint, 'stranger sees no bank connections');
select pg_temp.expect_error($$insert into public.inspections (workspace_id, property_id) select ws, '16100000-0000-0000-0000-000000000001' from fx$$, 'row-level security|foreign key');

-- Owner deletes the inspection; items and photos go with it.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000016a1', true);
delete from public.inspections where id = '16300000-0000-0000-0000-000000000001';
select pg_temp.assert_eq((select count(*) from public.inspection_photos), 0::bigint, 'photos cascade');

\echo 'inspections and bank feed tests passed'
rollback;
