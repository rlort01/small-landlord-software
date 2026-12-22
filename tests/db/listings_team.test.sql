-- Listings, inquiries and showings; owner-tenant messages; team invites; loans. Rolled back at the end.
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
  ('00000000-0000-0000-0000-0000000004a1', 'lt-owner@example.com'),
  ('00000000-0000-0000-0000-0000000004b2', 'renter@example.com'),
  ('00000000-0000-0000-0000-0000000004c3', 'helper@example.com'),
  ('00000000-0000-0000-0000-0000000004d4', 'other-owner@example.com');

-- Owner sets up a unit, tenant and listing.
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004a1', true);
create temp table fx as select public.create_workspace('Listing Test') as ws;
grant select on fx to anon;
insert into public.entities (id, workspace_id, name) values ('14000000-0000-0000-0000-000000000001', (select ws from fx), 'Oak LLC');
insert into public.properties (id, workspace_id, entity_id, name, address_line1, city, state, postal_code)
values ('24000000-0000-0000-0000-000000000001', (select ws from fx), '14000000-0000-0000-0000-000000000001', 'Oak', '5 Oak St', 'Denver', 'CO', '80202');
insert into public.units (id, workspace_id, property_id, label, bedrooms) values
  ('34000000-0000-0000-0000-000000000001', (select ws from fx), '24000000-0000-0000-0000-000000000001', 'A', 2);
insert into public.tenants (id, workspace_id, first_name, last_name, email)
values ('44000000-0000-0000-0000-000000000001', (select ws from fx), 'Rae', 'Renter', 'renter@example.com');
insert into public.listings (id, workspace_id, property_id, unit_id, title, rent_cents, prescreen_questions)
values ('74000000-0000-0000-0000-000000000001', (select ws from fx), '24000000-0000-0000-0000-000000000001',
        '34000000-0000-0000-0000-000000000001', 'Bright 2BR', 180000, '["Pets?"]');
insert into public.showing_slots (id, workspace_id, listing_id, starts_at, capacity) values
  ('75000000-0000-0000-0000-000000000001', (select ws from fx), '74000000-0000-0000-0000-000000000001', now() + interval '2 days', 1);
create temp table sl as select slug from public.listings where id = '74000000-0000-0000-0000-000000000001';
grant select on sl to anon;
select pg_temp.assert_eq(length((select slug from sl)), 12, 'slug length');

-- Drafts are invisible to the public.
reset role;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select pg_temp.assert_eq(public.listing_public((select slug from sl)), null::jsonb, 'draft hidden');
select pg_temp.expect_error($$select * from public.listings$$, 'permission denied');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004a1', true);
update public.listings set status = 'published' where id = '74000000-0000-0000-0000-000000000001';
select pg_temp.assert_eq((select published_at is not null from public.listings where id = '74000000-0000-0000-0000-000000000001'), true, 'published_at set');

-- A renter sees it, books the only spot, and the slot disappears.
reset role;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select pg_temp.assert_eq((public.listing_public((select slug from sl)) ->> 'rent_cents')::bigint, 180000::bigint, 'public rent');
select pg_temp.assert_eq(jsonb_array_length(public.listing_public((select slug from sl)) -> 'slots'), 1, 'one open slot');
select * from public.submit_listing_inquiry((select slug from sl),
  '{"name":"Lee","email":"Lee@Example.com","slot_id":"75000000-0000-0000-0000-000000000001","answers":[{"q":"Pets?","a":"No"}]}');
select pg_temp.assert_eq(jsonb_array_length(public.listing_public((select slug from sl)) -> 'slots'), 0, 'slot full');
select pg_temp.expect_error($$select * from public.submit_listing_inquiry((select slug from sl),
  '{"name":"Kim","email":"kim@example.com","slot_id":"75000000-0000-0000-0000-000000000001"}')$$, 'just taken');
select * from public.submit_listing_inquiry((select slug from sl), '{"name":"Kim","email":"kim@example.com","message":"Is parking included?"}');
select pg_temp.expect_error($$select * from public.submit_listing_inquiry('nope', '{"name":"X","email":"x@example.com"}')$$, 'no longer available');

-- Owner sees both leads and a notification.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004a1', true);
select pg_temp.assert_eq((select count(*) from public.listing_leads)::int, 2, 'owner sees leads');
select pg_temp.assert_eq((select email from public.listing_leads where name = 'Lee'), 'lee@example.com', 'email lowercased');
select pg_temp.assert_eq((select status from public.listing_leads where name = 'Lee'), 'showing', 'booked lead status');

-- Messages: the owner writes, the tenant reads and replies.
insert into public.messages (workspace_id, tenant_id, sender, body)
values ((select ws from fx), '44000000-0000-0000-0000-000000000001', 'owner', 'Welcome!');
select pg_temp.expect_error($$insert into public.messages (workspace_id, tenant_id, sender, body)
  values ((select ws from fx), '44000000-0000-0000-0000-000000000001', 'tenant', 'pretending')$$, 'row-level security');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004b2', true);
select public.claim_tenant_access();
select pg_temp.assert_eq((select count(*) from public.messages)::int, 1, 'tenant reads thread');
-- Now that the tenant has a portal login, owner messages notify them.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004a1', true);
insert into public.messages (workspace_id, tenant_id, sender, body)
values ((select ws from fx), '44000000-0000-0000-0000-000000000001', 'owner', 'Rent portal is ready.');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004b2', true);
select pg_temp.assert_eq((select count(*) from public.notifications where kind = 'message')::int, 1, 'tenant notified');
insert into public.messages (workspace_id, tenant_id, sender, body)
values ((select ws from fx), '44000000-0000-0000-0000-000000000001', 'tenant', 'Thanks!');
select pg_temp.expect_error($$insert into public.messages (workspace_id, tenant_id, sender, body)
  values ((select ws from fx), '44000000-0000-0000-0000-000000000001', 'owner', 'fake owner')$$, 'row-level security');
select public.mark_messages_read('44000000-0000-0000-0000-000000000001');
select pg_temp.assert_eq((select bool_and(read_at is not null) from public.messages where sender = 'owner'), true, 'tenant marked read');
select pg_temp.assert_eq((select count(*) from public.listing_leads)::int, 0, 'tenant cannot read leads');

-- A stranger sees nothing.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004d4', true);
create temp table fx2 as select public.create_workspace('Other') as ws;
select pg_temp.assert_eq((select count(*) from public.messages)::int, 0, 'stranger sees no messages');
select pg_temp.assert_eq((select count(*) from public.listings)::int, 0, 'stranger sees no listings');

-- Team: owner invites a helper; only the right email can accept.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004a1', true);
insert into public.workspace_invites (workspace_id, email, role) values ((select ws from fx), 'helper@example.com', 'bookkeeper');
insert into public.workspace_invites (workspace_id, email, role) values ((select ws from fx), 'other-owner@example.com', 'viewer');
select pg_temp.expect_error($$insert into public.workspace_invites (workspace_id, email, role) values ((select ws from fx), 'x@example.com', 'owner')$$, 'check');
create temp table inv as select email, token from public.workspace_invites;
grant select on inv to authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004b2', true);
select pg_temp.expect_error($$select public.accept_workspace_invite((select token from inv where email = 'helper@example.com'))$$, 'different email');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004d4', true);
select pg_temp.expect_error($$select public.accept_workspace_invite((select token from inv where email = 'other-owner@example.com'))$$, 'already has its own');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004c3', true);
select pg_temp.assert_eq((select role from public.workspace_invite_info((select token from inv where email = 'helper@example.com'))), 'bookkeeper', 'invite info');
select public.accept_workspace_invite((select token from inv where email = 'helper@example.com'));
select pg_temp.expect_error($$select public.accept_workspace_invite((select token from inv where email = 'helper@example.com'))$$, 'no longer valid');
select pg_temp.assert_eq((select count(*) from public.listings)::int, 1, 'helper sees workspace data');
select pg_temp.assert_eq((select count(*) from public.workspace_member_list((select ws from fx)))::int, 2, 'member list');
select pg_temp.assert_eq((select count(*) from public.workspace_invites)::int, 0, 'non-owner cannot read invites');

-- The last owner can't be removed or demoted.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004a1', true);
select pg_temp.expect_error($$update public.workspace_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000004a1'$$, 'at least one owner');
update public.workspace_members set role = 'viewer' where user_id = '00000000-0000-0000-0000-0000000004c3';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004c3', true);
select pg_temp.expect_error($$insert into public.property_loans (workspace_id, property_id, lender, original_principal_cents, annual_rate, term_months, first_payment_date)
  values ((select ws from fx), '24000000-0000-0000-0000-000000000001', 'Bank', 100, 5, 360, '2026-01-01')$$, 'row-level security');

-- Loans: owner adds one and records a payment.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004a1', true);
insert into public.property_loans (id, workspace_id, property_id, lender, original_principal_cents, annual_rate, term_months, first_payment_date)
values ('76000000-0000-0000-0000-000000000001', (select ws from fx), '24000000-0000-0000-0000-000000000001', 'First Bank', 20000000, 6.125, 360, '2026-01-01');
insert into public.loan_payments (workspace_id, loan_id, payment_number, paid_on, principal_cents, interest_cents)
values ((select ws from fx), '76000000-0000-0000-0000-000000000001', 1, '2026-01-01', 19000, 102083);
select pg_temp.expect_error($$insert into public.loan_payments (workspace_id, loan_id, payment_number, paid_on, principal_cents, interest_cents)
  values ((select ws from fx), '76000000-0000-0000-0000-000000000001', 1, '2026-01-01', 1, 1)$$, 'duplicate key');
select pg_temp.expect_error($$update public.loan_payments set principal_cents = 0$$, 'permission denied');

-- A login that sent messages can be deleted; the message stays, without its sender.
reset role;
select pg_temp.assert_eq((select is_nullable::text from information_schema.columns
  where table_schema = 'public' and table_name = 'messages' and column_name = 'sender_user_id'), 'YES', 'message sender can be cleared');

rollback;
\echo 'listings/team tests passed'
