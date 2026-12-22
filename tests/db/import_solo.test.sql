-- Solo plan door limit and the imported-lease billing start. Rolled back at the end.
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

do $$ begin
  if public.plan_door_limit('solo') <> 3 or public.plan_door_limit('starter') <> 10 then
    raise exception 'FAILED plan_door_limit';
  end if;
end $$;

insert into public.workspaces (id, name, plan) values ('00000000-0000-0000-0000-00000000501a', 'Solo test', 'solo');
select pg_temp.expect_error($$insert into public.workspaces (name, plan) values ('x', 'bogus')$$, 'check constraint');
insert into public.entities (id, workspace_id, name)
  values ('00000000-0000-0000-0000-00000000502a', '00000000-0000-0000-0000-00000000501a', 'Solo LLC');
insert into public.properties (id, workspace_id, entity_id, name, address_line1, city, state, postal_code)
  values ('00000000-0000-0000-0000-00000000503a', '00000000-0000-0000-0000-00000000501a', '00000000-0000-0000-0000-00000000502a',
          'Fourplex', '1 Solo St', 'Columbus', 'OH', '43201');
insert into public.units (id, workspace_id, property_id, label) values
  ('00000000-0000-0000-0000-00000000504a', '00000000-0000-0000-0000-00000000501a', '00000000-0000-0000-0000-00000000503a', 'A'),
  ('00000000-0000-0000-0000-00000000504b', '00000000-0000-0000-0000-00000000501a', '00000000-0000-0000-0000-00000000503a', 'B'),
  ('00000000-0000-0000-0000-00000000504c', '00000000-0000-0000-0000-00000000501a', '00000000-0000-0000-0000-00000000503a', 'C');
select pg_temp.expect_error($$insert into public.units (workspace_id, property_id, label)
  values ('00000000-0000-0000-0000-00000000501a', '00000000-0000-0000-0000-00000000503a', 'D')$$, 'Door limit reached for the solo plan');

-- Billing start must be the first of a month.
insert into public.leases (workspace_id, unit_id, status, start_date, rent_cents, billing_start_date)
  values ('00000000-0000-0000-0000-00000000501a', '00000000-0000-0000-0000-00000000504a', 'active', '2025-06-15', 120000, '2027-01-01');
select pg_temp.expect_error($$insert into public.leases (workspace_id, unit_id, status, start_date, rent_cents, billing_start_date)
  values ('00000000-0000-0000-0000-00000000501a', '00000000-0000-0000-0000-00000000504b', 'active', '2025-06-15', 120000, '2027-01-15')$$, 'check constraint');

-- Moov ids: only the service role sets them.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000505a', 'moov-owner@example.com');
insert into public.workspace_members (workspace_id, user_id, role)
  values ('00000000-0000-0000-0000-00000000501a', '00000000-0000-0000-0000-00000000505a', 'owner');
update public.entities set moov_account_id = 'acct_ok' where id = '00000000-0000-0000-0000-00000000502a';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000505a', true);
select pg_temp.expect_error($$update public.entities set moov_account_id = 'acct_evil' where id = '00000000-0000-0000-0000-00000000502a'$$, 'payout setup only');
update public.entities set name = 'Solo Holdings LLC' where id = '00000000-0000-0000-0000-00000000502a';
insert into public.tenants (id, workspace_id, first_name, last_name, moov_account_id)
  values ('00000000-0000-0000-0000-00000000506a', '00000000-0000-0000-0000-00000000501a', 'Pat', 'Doe', 'acct_evil');
select pg_temp.expect_error($$update public.tenants set moov_bank_label = 'x' where id = '00000000-0000-0000-0000-00000000506a'$$, 'payment setup only');
reset role;
do $$ begin
  if (select moov_account_id from public.tenants where id = '00000000-0000-0000-0000-00000000506a') is not null
     or (select moov_account_id from public.entities where id = '00000000-0000-0000-0000-00000000502a') <> 'acct_ok' then
    raise exception 'FAILED moov guards';
  end if;
end $$;

-- Stripe Connect ids: only the service role sets them too.
update public.entities set stripe_account_id = 'acct_stripe_ok', stripe_payouts_ready = true where id = '00000000-0000-0000-0000-00000000502a';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000505a', true);
select pg_temp.expect_error($$update public.entities set stripe_account_id = 'acct_evil' where id = '00000000-0000-0000-0000-00000000502a'$$, 'payout setup only');
select pg_temp.expect_error($$update public.entities set stripe_payouts_ready = false where id = '00000000-0000-0000-0000-00000000502a'$$, 'payout setup only');
-- The owner may choose who pays the bank fee.
update public.entities set ach_fee_to_tenant = true where id = '00000000-0000-0000-0000-00000000502a';
-- Disputes are written by webhooks only.
select pg_temp.expect_error($$insert into public.rent_disputes (workspace_id, payment_id, stripe_dispute_id, amount_cents, status)
  values ('00000000-0000-0000-0000-00000000501a', gen_random_uuid(), 'dp_evil', 100, 'lost')$$, 'permission denied');
insert into public.entities (id, workspace_id, name, entity_type, stripe_account_id, stripe_payouts_ready)
  values ('00000000-0000-0000-0000-00000000502f', '00000000-0000-0000-0000-00000000501a', 'Sneaky LLC', 'llc', 'acct_evil', true);
reset role;
do $$ begin
  if (select stripe_account_id from public.entities where id = '00000000-0000-0000-0000-00000000502a') <> 'acct_stripe_ok'
     or (select stripe_account_id from public.entities where id = '00000000-0000-0000-0000-00000000502f') is not null
     or (select stripe_payouts_ready from public.entities where id = '00000000-0000-0000-0000-00000000502f')
     or not (select ach_fee_to_tenant from public.entities where id = '00000000-0000-0000-0000-00000000502a') then
    raise exception 'FAILED stripe connect guards';
  end if;
end $$;

\echo import/solo tests passed
rollback;
