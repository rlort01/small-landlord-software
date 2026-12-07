-- Security hardening flagged by the Supabase advisor.
--
-- 1. RLS helper functions move to a schema the Data API does not expose, so
--    they can't be called directly as /rest/v1/rpc/... endpoints. Policies
--    reference functions by OID, so they keep working after the move.
-- 2. Only signed-in users may execute them (policies run as the caller).
-- 3. Every function gets a fixed search_path.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

alter function public.is_workspace_member(uuid) set schema private;
alter function public.is_workspace_writer(uuid) set schema private;
alter function public.is_workspace_owner(uuid) set schema private;
alter function public.is_lease_tenant(uuid) set schema private;
alter function public.gl_account_system_key(uuid) set schema private;

do $$
declare
  f text;
begin
  foreach f in array array[
    'private.is_workspace_member(uuid)', 'private.is_workspace_writer(uuid)', 'private.is_workspace_owner(uuid)',
    'private.is_lease_tenant(uuid)', 'private.gl_account_system_key(uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;

  foreach f in array array[
    'public.check_partner_pct()', 'public.plan_door_limit(text)', 'public.enforce_door_limit()',
    'public.gl_normal_sign(text)', 'public.seed_chart_of_accounts(uuid)', 'public.entities_seed_chart()',
    'public.protect_system_accounts()', 'public.check_entry_balanced()', 'public.check_line_dimensions()',
    'public.check_period_open()', 'public.prevent_ledger_mutation()',
    'public.post_journal_entry(uuid, date, text, jsonb, text, uuid, text)',
    'public.reverse_journal_entry(uuid, date, text)'
  ] loop
    execute format('alter function %s set search_path = public', f);
  end loop;
end $$;

-- Internal helpers that nobody should call over the API.
revoke execute on function public.seed_chart_of_accounts(uuid) from public, anon, authenticated;
revoke execute on function public.post_journal_entry(uuid, date, text, jsonb, text, uuid, text) from public, anon;
revoke execute on function public.reverse_journal_entry(uuid, date, text) from public, anon;
grant execute on function public.post_journal_entry(uuid, date, text, jsonb, text, uuid, text) to authenticated, service_role;
grant execute on function public.reverse_journal_entry(uuid, date, text) to authenticated, service_role;
