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
select pg_temp.expect_error($$insert into public.workspaces (name, plan) values ('x', 'free')$$, 'check constraint');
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

\echo import/solo tests passed
rollback;
