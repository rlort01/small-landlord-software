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

-- Feedback: insert own, can't read it back, can't pose as someone else.
insert into public.feedback (kind, message, page) values ('bug', 'Rent page is blank', '/app/tenants');
select pg_temp.expect_error($$select count(*) from public.feedback$$, 'permission denied');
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
select pg_temp.assert_eq((select allowed from public.use_skip_question(3)), true, 'second user q1');

reset role;
select pg_temp.assert_eq((select count(*) from public.feedback), 1::bigint, 'feedback stored');
select pg_temp.assert_eq((select user_id from public.feedback), '00000000-0000-0000-0000-0000000004a1'::uuid, 'feedback owner from auth.uid');

-- Anonymous visitors get nothing.
set local role anon;
select pg_temp.expect_error($$select public.use_skip_question(3)$$, 'permission denied');
select pg_temp.expect_error($$insert into public.feedback (message) values ('x')$$, 'permission denied');
reset role;

rollback;
\echo feedback tests passed
