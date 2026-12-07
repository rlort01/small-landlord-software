-- Rental applications, applicant access, screening orders and Motion PMG's margin. Rolled back at the end.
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
  ('00000000-0000-0000-0000-0000000003a1', 'app-owner@example.com'),
  ('00000000-0000-0000-0000-0000000003b2', 'stranger@example.com');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000003a1', true);
create temp table fx as select public.create_workspace('Apply Test') as ws;
grant select on fx to anon;
insert into public.entities (id, workspace_id, name) values ('13000000-0000-0000-0000-000000000001', (select ws from fx), 'Elm LLC');
insert into public.properties (id, workspace_id, entity_id, name, address_line1, city, state, postal_code)
values ('23000000-0000-0000-0000-000000000001', (select ws from fx), '13000000-0000-0000-0000-000000000001', 'Elm', '1 Elm St', 'Austin', 'TX', '78701');
insert into public.units (id, workspace_id, property_id, label, market_rent_cents) values
  ('33000000-0000-0000-0000-000000000001', (select ws from fx), '23000000-0000-0000-0000-000000000001', '2B', 165000);
insert into public.application_links (id, workspace_id, property_id, unit_id)
values ('63000000-0000-0000-0000-000000000001', (select ws from fx), '23000000-0000-0000-0000-000000000001', '33000000-0000-0000-0000-000000000001');
create temp table tok as select token from public.application_links where id = '63000000-0000-0000-0000-000000000001';
grant select on tok to anon;
select pg_temp.assert_eq(length((select token from tok)), 64, 'token length');

-- Applicant (anon) sees the listing and applies.
reset role;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select pg_temp.assert_eq((select rent_cents from public.application_link_info((select token from tok))), 165000::bigint, 'link rent');
select pg_temp.assert_eq((select count(*) from public.application_link_info('nope')), 0::bigint, 'bad token');
select pg_temp.expect_error($$select * from public.rental_applications$$, 'permission denied');
select pg_temp.expect_error($$select * from public.submit_rental_application((select token from tok),
  '{"first_name":"Ana","last_name":"Applicant","email":"ana@example.com"}', '{"agreed":false,"name":"Ana Applicant"}')$$, 'consent');
select pg_temp.expect_error($$select * from public.submit_rental_application((select token from tok),
  '{"first_name":"Ana","last_name":"Applicant","email":"ana@example.com","ssn_last4":"123456789"}',
  '{"agreed":true,"name":"Ana Applicant","version":"v1"}')$$, 'check');
create temp table app as select * from public.submit_rental_application((select token from tok),
  '{"first_name":"Ana","last_name":"Applicant","email":"Ana@Example.com","ssn_last4":"6789","monthly_income_cents":"550000",
    "details":{"pets":[{"kind":"cat","name":"Mo"}],"occupants":[{"name":"Kid A","relationship":"child"}]}}',
  '{"agreed":true,"name":"Ana Applicant","version":"v1","ip":"203.0.113.5"}');
grant select on app to authenticated;
select pg_temp.assert_eq((select status from public.application_status((select application_id from app), (select access_key from app))), 'submitted', 'status via key');
select pg_temp.assert_eq((select count(*) from public.application_status((select application_id from app), repeat('0', 64))), 0::bigint, 'wrong key');

-- Uploads must carry the key and the right workspace/application folders.
select pg_temp.assert_eq(public.application_upload_ok((select ws from fx)::text || '/' || (select application_id from app)::text || '/' || (select access_key from app) || '/paystub.pdf'), true, 'upload ok');
select pg_temp.assert_eq(public.application_upload_ok((select ws from fx)::text || '/' || (select application_id from app)::text || '/' || repeat('a', 64) || '/x.pdf'), false, 'upload bad key');
select public.register_application_document((select application_id from app), (select access_key from app), 'Pay stub',
  (select ws from fx)::text || '/' || (select application_id from app)::text || '/' || (select access_key from app) || '/paystub.pdf', 1234);
select pg_temp.expect_error($$select public.register_application_document((select application_id from app), (select access_key from app), 'x',
  'someone-else/' || (select application_id from app)::text || '/' || (select access_key from app) || '/x.pdf', 1)$$, 'closed');
-- Anon cannot order or settle screenings.
select pg_temp.expect_error($$select * from public.order_screening((select application_id from app), 'basic', 'sandbox')$$, 'permission denied');
select pg_temp.expect_error($$select public.settle_screening_payment(gen_random_uuid(), 'pi', false)$$, 'permission denied');

-- Owner reviews.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000003a1', true);
select pg_temp.assert_eq((select email from public.rental_applications), 'ana@example.com', 'email lowercased');
select pg_temp.assert_eq((select count(*) from public.application_documents), 1::bigint, 'document registered');
select pg_temp.assert_eq((select count(*) from public.notifications where kind = 'application_new'), 1::bigint, 'owner notified');
-- Owners cannot rewrite what the applicant submitted, or insert applications.
select pg_temp.expect_error($$update public.rental_applications set monthly_income_cents = 1$$, 'permission denied');
select pg_temp.expect_error($$insert into public.rental_applications (workspace_id, property_id, first_name, last_name, email, consent_name, consent_version)
  values ((select ws from fx), '23000000-0000-0000-0000-000000000001', 'F', 'L', 'f@example.com', 'F L', 'v1')$$, 'permission denied');
update public.rental_applications set status = 'info_requested', info_request = 'Please upload two recent pay stubs.';
select pg_temp.assert_eq((select info_requested_at is not null from public.rental_applications), true, 'info requested time');

-- Owners can see the price but not Motion PMG's cost or margin.
select pg_temp.assert_eq((select price_cents from public.screening_products where key = 'basic'), 3500, 'price visible');
select pg_temp.expect_error($$select cost_cents from public.screening_products$$, 'permission denied');
select pg_temp.expect_error($$select * from public.screening_charges$$, 'permission denied');
select pg_temp.expect_error($$select * from public.screening_margin_report$$, 'permission denied');
select pg_temp.expect_error($$insert into public.screening_requests (workspace_id, applicant_name) values ((select ws from fx), 'x')$$, 'permission denied');

-- Order a sandbox screening and complete it.
create temp table scr as select * from public.order_screening((select application_id from app), 'plus', 'sandbox');
select pg_temp.assert_eq((select price_cents from scr), 4900, 'order price');
select pg_temp.assert_eq((select screening_id from public.order_screening((select application_id from app), 'plus', 'sandbox')), (select screening_id from scr), 'unpaid order reused');
select public.mark_screening_checkout((select screening_id from scr), 'cs_test_1');
select public.sandbox_complete_screening((select screening_id from scr), 712, 'accept', 'Credit score 712.');
select pg_temp.assert_eq((select charge_status from public.screening_requests where id = (select screening_id from scr)), 'sandbox', 'sandbox paid');
select pg_temp.assert_eq((select summary like 'SAMPLE DATA%' from public.screening_requests where id = (select screening_id from scr)), true, 'labelled sample');
select pg_temp.expect_error($$select public.sandbox_complete_screening((select screening_id from scr), 700, 'accept', 'again')$$, 'not a sandbox');
select pg_temp.expect_error($$select * from public.order_screening((select application_id from app), 'plus', 'sandbox')$$, 'already');

-- Deciding after a report flags an adverse action notice.
update public.rental_applications set status = 'denied', denial_reasons = array['credit'];
select pg_temp.assert_eq((select used_consumer_report from public.rental_applications), true, 'used report');
select pg_temp.assert_eq((select decided_by from public.rental_applications), '00000000-0000-0000-0000-0000000003a1'::uuid, 'decided by');
select pg_temp.assert_eq((select can_upload from public.application_status((select application_id from app), (select access_key from app))), false, 'uploads close after decision');
select pg_temp.expect_error($$select * from public.order_screening((select application_id from app), 'basic', 'sandbox')$$, 'before a decision');

-- A stranger sees nothing.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000003b2', true);
select pg_temp.assert_eq((select count(*) from public.rental_applications), 0::bigint, 'stranger cannot read');
select pg_temp.assert_eq((select count(*) from public.application_links), 0::bigint, 'stranger links');

-- Live workspaces cannot use the sandbox path; Motion PMG's books show the margin.
reset role;
update public.workspaces set billing_mode = 'live' where id = (select ws from fx);
select pg_temp.assert_eq((select margin_cents from public.screening_charges), 700, 'margin recorded');
select pg_temp.assert_eq((select margin_cents from public.screening_margin_report where mode = 'sandbox'), 700::bigint, 'report margin');
update public.rental_applications set status = 'submitted';
update public.screening_requests set status = 'canceled';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000003a1', true);
create temp table scr2 as select * from public.order_screening((select application_id from app), 'basic', 'sandbox');
select pg_temp.expect_error($$select public.sandbox_complete_screening((select screening_id from scr2), 700, 'accept', 'x')$$, 'billing is live');
reset role;
select public.settle_screening_payment((select screening_id from scr2), 'pi_test_123', false);
select pg_temp.assert_eq((select count(*) from public.screening_charges where mode = 'test'), 1::bigint, 'stripe charge recorded');
select pg_temp.assert_eq((select status from public.screening_requests where id = (select screening_id from scr2)), 'in_progress', 'in progress after payment');

rollback;
