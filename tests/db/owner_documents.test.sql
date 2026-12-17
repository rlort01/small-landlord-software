-- Owner-written templates and the owner-documents acknowledgment. Rolled back at the end.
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
  ('00000000-0000-0000-0000-0000000005a1', 'docs-one@example.com'),
  ('00000000-0000-0000-0000-0000000005b2', 'docs-two@example.com');
insert into public.workspaces (id, name) values
  ('00000000-0000-0000-0000-0000000005f1', 'Docs One'),
  ('00000000-0000-0000-0000-0000000005f2', 'Docs Two');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000005f1', '00000000-0000-0000-0000-0000000005a1', 'owner'),
  ('00000000-0000-0000-0000-0000000005f2', '00000000-0000-0000-0000-0000000005b2', 'owner');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000005a1', true);

-- Acknowledgment: record your own, once per version; can't post for someone else,
-- for a workspace you're not in, or change or delete it afterward.
insert into public.legal_acknowledgments (workspace_id, kind, version, statement)
  values ('00000000-0000-0000-0000-0000000005f1', 'owner_documents', 'v1', '- I am responsible.');
select pg_temp.assert_eq((select count(*) from public.legal_acknowledgments), 1::bigint, 'own ack visible');
select pg_temp.expect_error($$insert into public.legal_acknowledgments (kind, version, statement) values ('owner_documents', 'v1', 'x')$$, 'duplicate key');
select pg_temp.expect_error($$insert into public.legal_acknowledgments (user_id, kind, version, statement) values ('00000000-0000-0000-0000-0000000005b2', 'owner_documents', 'v1', 'x')$$, 'row-level security');
select pg_temp.expect_error($$insert into public.legal_acknowledgments (workspace_id, kind, version, statement) values ('00000000-0000-0000-0000-0000000005f2', 'owner_documents', 'v2', 'x')$$, 'row-level security');
select pg_temp.expect_error($$insert into public.legal_acknowledgments (kind, version, statement) values ('other', 'v2', 'x')$$, 'check constraint');
select pg_temp.expect_error($$update public.legal_acknowledgments set statement = 'changed'$$, 'permission denied');
select pg_temp.expect_error($$delete from public.legal_acknowledgments$$, 'permission denied');

-- Templates: any number, of any type; bad types rejected.
insert into public.lease_templates (workspace_id, name, category, body) values
  ('00000000-0000-0000-0000-0000000005f1', 'My lease', 'lease', 'Lease for {{tenant_names}}'),
  ('00000000-0000-0000-0000-0000000005f1', '30-day non-renewal', 'termination', 'Move out by {{move_out_date}}'),
  ('00000000-0000-0000-0000-0000000005f1', 'Pet addendum', 'addendum', 'Pets: {{pets}}');
select pg_temp.assert_eq((select count(*) from public.lease_templates), 3::bigint, 'three templates');
select pg_temp.assert_eq((select ai_assisted from public.lease_templates where name = 'My lease'), false, 'not AI by default');
select pg_temp.expect_error($$insert into public.lease_templates (workspace_id, name, category, body) values ('00000000-0000-0000-0000-0000000005f1', 'x', 'bogus', 'x')$$, 'check constraint');

-- The other owner sees none of it.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000005b2', true);
select pg_temp.assert_eq((select count(*) from public.legal_acknowledgments), 0::bigint, 'acks private');
select pg_temp.assert_eq((select count(*) from public.lease_templates), 0::bigint, 'templates private');

rollback;
