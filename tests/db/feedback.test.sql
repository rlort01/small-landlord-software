-- Beta feedback and the daily Skip cap. Rolled back at the end.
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
  ('00000000-0000-0000-0000-0000000004a1', 'fb-one@example.com'),
  ('00000000-0000-0000-0000-0000000004b2', 'fb-two@example.com');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004a1', true);

-- Feedback: insert own (with an app-chosen id), see it only through my_feedback(), can't pose as someone else.
insert into public.feedback (id, kind, message, page) values ('00000000-0000-0000-0000-00000000f001', 'bug', 'Rent page is blank', '/app/tenants');
select pg_temp.assert_eq((select count(*) from public.feedback), 0::bigint, 'non-staff read no feedback rows');
select pg_temp.assert_eq((select count(*) from public.my_feedback()), 1::bigint, 'submitter sees own item');
select pg_temp.assert_eq((select status from public.my_feedback()), 'new', 'new items start as new');
select pg_temp.assert_eq(public.is_staff(), false, 'not staff');
update public.feedback set status = 'approved';
select pg_temp.expect_error($$update public.feedback set triage = '{}'::jsonb$$, 'permission denied');
select pg_temp.expect_error($$insert into public.feedback (user_id, message) values ('00000000-0000-0000-0000-0000000004b2', 'x')$$, 'permission denied');
select pg_temp.expect_error($$insert into public.feedback (kind, message) values ('rant', 'x')$$, 'check constraint');
select pg_temp.expect_error($$insert into public.feedback (message) values ('')$$, 'check constraint');

-- Skip cap: 3 allowed, 4th refused, counter stays at 3.
select pg_temp.assert_eq((select allowed from public.use_skip_question(3)), true, 'q1');
select pg_temp.assert_eq((select allowed from public.use_skip_question(3)), true, 'q2');
select pg_temp.assert_eq((select used from public.use_skip_question(3)), 3, 'q3 count');
select pg_temp.assert_eq((select allowed from public.use_skip_question(3)), false, 'q4 refused');
select pg_temp.assert_eq((select questions from public.skip_usage), 3, 'counter capped');
select pg_temp.expect_error($$update public.skip_usage set questions = 0$$, 'permission denied');

-- Another person has their own allowance and can't see the first one's row.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004b2', true);
select pg_temp.assert_eq((select count(*) from public.skip_usage), 0::bigint, 'usage rows are private');
select pg_temp.assert_eq((select count(*) from public.my_feedback()), 0::bigint, 'others cannot see my feedback');
select pg_temp.assert_eq((select allowed from public.use_skip_question(3)), true, 'second user q1');

reset role;
select pg_temp.assert_eq((select count(*) from public.feedback), 1::bigint, 'feedback stored');
select pg_temp.assert_eq((select user_id from public.feedback), '00000000-0000-0000-0000-0000000004a1'::uuid, 'feedback owner from auth.uid');
select pg_temp.assert_eq((select status from public.feedback), 'new', 'non-staff update changed nothing');

-- Staff read every item and record a decision and reply; the submitter then sees the reply.
insert into public.app_staff (user_id) values ('00000000-0000-0000-0000-0000000004b2');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004b2', true);
select pg_temp.assert_eq(public.is_staff(), true, 'staff');
select pg_temp.assert_eq((select count(*) from public.feedback), 1::bigint, 'staff read all');
update public.feedback set status = 'approved', reply = 'On our list!', reviewed_by = auth.uid(), reviewed_at = now();
select pg_temp.expect_error($$update public.feedback set status = 'shipped'$$, 'check constraint');
select pg_temp.expect_error($$update public.feedback set message = 'edited'$$, 'permission denied');
select pg_temp.expect_error($$select count(*) from public.app_staff$$, 'permission denied');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000004a1', true);
select pg_temp.assert_eq((select reply from public.my_feedback()), 'On our list!', 'submitter sees the reply');
select pg_temp.assert_eq((select status from public.my_feedback()), 'approved', 'submitter sees the status');
reset role;

-- Anonymous visitors get nothing.
set local role anon;
select pg_temp.expect_error($$select public.use_skip_question(3)$$, 'permission denied');
select pg_temp.expect_error($$insert into public.feedback (message) values ('x')$$, 'permission denied');
select pg_temp.expect_error($$select * from public.my_feedback()$$, 'permission denied');
select pg_temp.expect_error($$select public.is_staff()$$, 'permission denied');
reset role;

rollback;
\echo feedback tests passed
