-- Explicit Data API grants. New Supabase projects no longer give the API
-- roles read/write access to new tables by default, so we grant exactly what
-- each role needs. Row level security still decides which rows are visible.

revoke all on all tables in schema public from anon;
revoke truncate, trigger, references on all tables in schema public from authenticated;

grant select, insert, update, delete on
  public.workspaces, public.workspace_members, public.entities, public.entity_partners,
  public.properties, public.units, public.tenants, public.vendors,
  public.leases, public.lease_tenants, public.lease_recurring_charges, public.gl_accounts
to authenticated;

-- The ledger is append-only: no update or delete for anyone through the API.
grant select, insert on public.journal_entries, public.journal_lines to authenticated;

grant select on
  public.gl_account_balances, public.lease_ledger, public.lease_balances,
  public.rent_roll, public.schedule_e_summary, public.vendor_1099_totals
to authenticated;

-- Scheduled jobs use the service role.
grant select, insert, update, delete on all tables in schema public to service_role;
