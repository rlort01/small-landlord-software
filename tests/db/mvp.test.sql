-- Tenant portal, payments, e-sign, notifications, billing guard, documents,
-- access codes and state rules. Rolled back at the end.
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
  ('00000000-0000-0000-0000-0000000002a1', 'mvp-owner@example.com'),
  ('00000000-0000-0000-0000-0000000002b2', 'Renter@Example.com'),
  ('00000000-0000-0000-0000-0000000002c3', 'other-renter@example.com');

-- Owner sets up a lease.
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000002a1', true);
create temp table fx as select public.create_workspace('MVP Test') as ws;
insert into public.entities (id, workspace_id, name) values ('12000000-0000-0000-0000-000000000001', (select ws from fx), 'Cedar LLC');
insert into public.properties (id, workspace_id, entity_id, name, address_line1, city, state, postal_code, year_built, mortgage_lender, insurance_renewal_date)
values ('22000000-0000-0000-0000-000000000001', (select ws from fx), '12000000-0000-0000-0000-000000000001', 'Cedar', '1 Cedar St', 'Albany', 'NY', '12207', 1950, 'First Bank', '2027-03-01');
insert into public.units (id, workspace_id, property_id, label) values
  ('32000000-0000-0000-0000-000000000001', (select ws from fx), '22000000-0000-0000-0000-000000000001', '1A');
insert into public.tenants (id, workspace_id, first_name, last_name, email, id_type, id_last4, monthly_income_cents) values
  ('42000000-0000-0000-0000-000000000001', (select ws from fx), 'Rae', 'Renter', 'renter@example.com', 'ssn', '1234', 600000),
  ('42000000-0000-0000-0000-000000000002', (select ws from fx), 'Odo', 'Other', 'other-renter@example.com', null, null, null);
insert into public.leases (id, workspace_id, unit_id, status, start_date, rent_cents, deposit_cents) values
  ('52000000-0000-0000-0000-000000000001', (select ws from fx), '32000000-0000-0000-0000-000000000001', 'active', '2026-01-01', 150000, 150000);
insert into public.lease_tenants (lease_id, tenant_id, workspace_id, is_primary) values
  ('52000000-0000-0000-0000-000000000001', '42000000-0000-0000-0000-000000000001', (select ws from fx), true);
select public.post_journal_entry('12000000-0000-0000-0000-000000000001', '2026-12-01', 'rent_charge',
  '[{"account":"accounts_receivable","debit_cents":150000,"lease_id":"52000000-0000-0000-0000-000000000001","property_id":"22000000-0000-0000-0000-000000000001"},
    {"account":"rent_income","credit_cents":150000,"lease_id":"52000000-0000-0000-0000-000000000001","property_id":"22000000-0000-0000-0000-000000000001"}]', 'Rent Dec');
insert into public.property_access (workspace_id, property_id, label, secret)
values ((select ws from fx), '22000000-0000-0000-0000-000000000001', 'Lockbox', '4321');
insert into public.tenant_pets (workspace_id, tenant_id, name, kind) values ((select ws from fx), '42000000-0000-0000-0000-000000000001', 'Rex', 'dog');
insert into public.documents (workspace_id, lease_id, name, storage_path, visible_to_tenant) values
  ((select ws from fx), '52000000-0000-0000-0000-000000000001', 'Move-in checklist', (select ws from fx)::text || '/lease/a.pdf', true),
  ((select ws from fx), '52000000-0000-0000-0000-000000000001', 'Owner notes', (select ws from fx)::text || '/lease/b.pdf', false);
select pg_temp.expect_error($$insert into public.documents (workspace_id, name, storage_path)
  values ((select ws from fx), 'x', 'some-other-workspace/x.pdf')$$, 'check');

-- Billing fields can't be changed directly; the sandbox function can.
select pg_temp.expect_error($$update public.workspaces set plan = 'portfolio' where id = (select ws from fx)$$, 'billing only');
update public.workspaces set name = 'MVP Test Renamed' where id = (select ws from fx);
select public.sandbox_change_plan((select ws from fx), 'growth', 'year');
select pg_temp.assert_eq((select plan || '/' || billing_interval || '/' || subscription_status from public.workspaces where id = (select ws from fx)),
  'growth/year/active', 'sandbox plan change');

-- State rules are readable.
select pg_temp.assert_eq((select value from public.state_rules where state = 'NY' and rule_key = 'late_fee_max_cents'), 5000::numeric, 'NY late fee cap');

-- Tenant claims portal access by confirmed email (case-insensitive).
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000002b2', true);
select pg_temp.assert_eq(public.claim_tenant_access(), 1, 'tenant claims access');
select pg_temp.assert_eq((select count(*) from public.my_leases())::int, 1, 'tenant sees own lease');
select pg_temp.assert_eq((select balance_due_cents from public.my_leases()), 150000::bigint, 'tenant sees balance');
select pg_temp.assert_eq((select count(*) from public.properties)::int, 0, 'tenant cannot read properties');
select pg_temp.assert_eq((select count(*) from public.property_access)::int, 0, 'tenant cannot read access codes');
select pg_temp.assert_eq((select count(*) from public.documents)::int, 1, 'tenant sees only shared documents');
select pg_temp.assert_eq((select count(*) from public.tenant_pets)::int, 0, 'tenant cannot read owner records');

-- Tenant pays online in sandbox; the payment posts to the ledger.
insert into public.payments (id, workspace_id, lease_id, tenant_id, amount_cents, method)
values ('82000000-0000-0000-0000-000000000001', (select ws from fx), '52000000-0000-0000-0000-000000000001',
        '42000000-0000-0000-0000-000000000001', 100000, 'ach');
select pg_temp.expect_error($$insert into public.payments (workspace_id, lease_id, tenant_id, amount_cents, method, status)
  values ((select ws from fx), '52000000-0000-0000-0000-000000000001', '42000000-0000-0000-0000-000000000001', 100, 'ach', 'succeeded')$$,
  'row-level security');
select pg_temp.expect_error($$update public.payments set status = 'succeeded'$$, 'permission denied');
select public.settle_payment('82000000-0000-0000-0000-000000000001');
select public.settle_payment('82000000-0000-0000-0000-000000000001'); -- idempotent
select pg_temp.assert_eq((select balance_due_cents from public.my_leases()), 50000::bigint, 'payment reduces balance');
select pg_temp.assert_eq((select status from public.payments where id = '82000000-0000-0000-0000-000000000001'), 'succeeded', 'payment succeeded');

-- Another user can't see or settle it.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000002c3', true);
select public.claim_tenant_access();
select pg_temp.assert_eq((select count(*) from public.my_leases())::int, 0, 'other renter has no lease here');
select pg_temp.assert_eq((select count(*) from public.payments)::int, 0, 'other renter sees no payments');
insert into public.payments (id, workspace_id, lease_id, amount_cents, method)
select '82000000-0000-0000-0000-000000000009', (select ws from fx), '52000000-0000-0000-0000-000000000001', 100, 'ach'
 where false;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000002a1', true);
insert into public.payments (id, workspace_id, lease_id, tenant_id, amount_cents, method)
values ('82000000-0000-0000-0000-000000000002', (select ws from fx), '52000000-0000-0000-0000-000000000001',
        '42000000-0000-0000-0000-000000000001', 100, 'ach');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000002c3', true);
select pg_temp.expect_error($$select public.settle_payment('82000000-0000-0000-0000-000000000002')$$, 'not allowed');

-- Owner was notified of the payment.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000002a1', true);
select pg_temp.assert_eq((select count(*) from public.notifications where kind = 'payment_succeeded')::int, 1, 'owner notified of payment');

-- E-sign: owner sends, tenant and owner sign, document completes.
insert into public.lease_documents (id, workspace_id, lease_id, title, body, status) values
  ('92000000-0000-0000-0000-000000000001', (select ws from fx), '52000000-0000-0000-0000-000000000001', 'Lease', 'Terms...', 'sent');
select pg_temp.expect_error($$update public.lease_documents set body = 'Changed' where id = '92000000-0000-0000-0000-000000000001'$$, 'can''t be edited');
insert into public.lease_signatures (workspace_id, document_id, signer_kind, signed_name, consent)
values ((select ws from fx), '92000000-0000-0000-0000-000000000001', 'owner', 'Owner Person', true);
select pg_temp.assert_eq((select status from public.lease_documents where id = '92000000-0000-0000-0000-000000000001'), 'sent', 'waiting on tenant');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000002b2', true);
select pg_temp.assert_eq((select count(*) from public.notifications where kind = 'document_to_sign')::int, 1, 'tenant notified to sign');
select pg_temp.expect_error($$insert into public.lease_signatures (workspace_id, document_id, signer_kind, tenant_id, signed_name, consent)
  values ((select ws from fx), '92000000-0000-0000-0000-000000000001', 'tenant', '42000000-0000-0000-0000-000000000002', 'Odo Other', true)$$,
  'row-level security|not a tenant');
insert into public.lease_signatures (workspace_id, document_id, signer_kind, tenant_id, signed_name, consent)
values ((select ws from fx), '92000000-0000-0000-0000-000000000001', 'tenant', '42000000-0000-0000-0000-000000000001', 'Rae Renter', true);
select pg_temp.assert_eq((select status from public.lease_documents where id = '92000000-0000-0000-0000-000000000001'), 'signed', 'document completes');
select pg_temp.assert_eq((select count(distinct body_sha256)::int from public.lease_signatures), 1, 'signatures stamp the same text');

-- Maintenance: tenant request notifies the owner; status change notifies the tenant.
insert into public.maintenance_requests (workspace_id, entity_id, property_id, lease_id, title, reported_by_tenant_id)
values ((select ws from fx), '12000000-0000-0000-0000-000000000001', '22000000-0000-0000-0000-000000000001',
        '52000000-0000-0000-0000-000000000001', 'Leaky faucet', '42000000-0000-0000-0000-000000000001');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000002a1', true);
select pg_temp.assert_eq((select count(*) from public.notifications where kind = 'maintenance_new')::int, 1, 'owner notified of request');
update public.maintenance_requests set status = 'scheduled', scheduled_for = '2026-12-10' where title = 'Leaky faucet';
update public.notifications set read_at = now();
select pg_temp.expect_error($$update public.notifications set title = 'x'$$, 'permission denied');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000002b2', true);
select pg_temp.assert_eq((select count(*) from public.notifications where kind = 'maintenance_status')::int, 1, 'tenant notified of status');

-- Compliance overrides are logged by writers.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000002a1', true);
insert into public.compliance_acknowledgments (workspace_id, lease_id, state, rule_key, message)
values ((select ws from fx), '52000000-0000-0000-0000-000000000001', 'NY', 'late_fee_max_cents', 'Late fee above $50 cap');
select pg_temp.expect_error($$delete from public.compliance_acknowledgments$$, 'permission denied');

-- Service role can fail and reverse a returned payment.
reset role;
select set_config('request.jwt.claim.role', 'service_role', true);
select public.fail_payment('82000000-0000-0000-0000-000000000001', 'R01 insufficient funds', 'returned');
select public.fail_payment('82000000-0000-0000-0000-000000000001', 'R01 insufficient funds', 'returned'); -- Stripe may repeat an event
select pg_temp.assert_eq((select entry_date from public.journal_entries where source_type = 'payment' and source_id = '82000000-0000-0000-0000-000000000001'),
  (now() at time zone 'America/New_York')::date, 'online payment is dated in the business time zone');

-- Once the owner takes real payments, nobody can settle a simulated one.
update public.entities set stripe_account_id = 'acct_test', stripe_payouts_ready = true where id = '12000000-0000-0000-0000-000000000001';
select set_config('request.jwt.claim.role', '', true);
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000002b2', true);
select pg_temp.assert_eq((select balance_due_cents from public.my_leases()), 150000::bigint, 'returned payment restores balance');
insert into public.payments (id, workspace_id, lease_id, tenant_id, amount_cents, method)
values ('82000000-0000-0000-0000-000000000003', (select ws from fx), '52000000-0000-0000-0000-000000000001',
        '42000000-0000-0000-0000-000000000001', 150000, 'ach');
select pg_temp.expect_error($$select public.settle_payment('82000000-0000-0000-0000-000000000003')$$, 'not allowed');
select pg_temp.assert_eq((select balance_due_cents from public.my_leases()), 150000::bigint, 'a simulated payment changes nothing');

rollback;
