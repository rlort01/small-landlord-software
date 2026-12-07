-- Row level security. Workspace members see and manage their workspace's data.
-- Ledger tables are insert-only for members (the immutability triggers block
-- update and delete regardless). Tenants with a portal login can read their own
-- leases and the receivable lines on them.

create or replace function public.is_workspace_member(p_workspace_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspace_members
     where workspace_id = p_workspace_id and user_id = auth.uid())
$$;

create or replace function public.is_workspace_writer(p_workspace_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspace_members
     where workspace_id = p_workspace_id and user_id = auth.uid()
       and role in ('owner', 'admin', 'bookkeeper'))
$$;

create or replace function public.is_workspace_owner(p_workspace_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspace_members
     where workspace_id = p_workspace_id and user_id = auth.uid() and role = 'owner')
$$;

create or replace function public.is_lease_tenant(p_lease_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.lease_tenants lt join public.tenants t on t.id = lt.tenant_id
     where lt.lease_id = p_lease_id and t.user_id = auth.uid())
$$;

create or replace function public.gl_account_system_key(p_gl_account_id uuid) returns text
language sql stable security definer set search_path = public as $$
  select system_key from public.gl_accounts where id = p_gl_account_id
$$;

-- Creating a workspace makes the creator its owner.
create or replace function public.create_workspace(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  insert into public.workspaces (name) values (p_name) returning id into v_id;
  insert into public.workspace_members (workspace_id, user_id, role) values (v_id, auth.uid(), 'owner');
  return v_id;
end $$;

revoke execute on function public.create_workspace(text) from public, anon;
grant execute on function public.create_workspace(text) to authenticated;

-- Workspaces
alter table public.workspaces enable row level security;
create policy workspaces_select on public.workspaces for select to authenticated
  using (public.is_workspace_member(id));
create policy workspaces_update on public.workspaces for update to authenticated
  using (public.is_workspace_owner(id));

alter table public.workspace_members enable row level security;
create policy workspace_members_select on public.workspace_members for select to authenticated
  using (public.is_workspace_member(workspace_id));
-- Only owners manage membership. Helpers are security definer so these
-- policies never query workspace_members under RLS (which would recurse).
create policy workspace_members_owner_insert on public.workspace_members for insert to authenticated
  with check (public.is_workspace_owner(workspace_id));
create policy workspace_members_owner_update on public.workspace_members for update to authenticated
  using (public.is_workspace_owner(workspace_id)) with check (public.is_workspace_owner(workspace_id));
create policy workspace_members_owner_delete on public.workspace_members for delete to authenticated
  using (public.is_workspace_owner(workspace_id));

-- Standard member policies for portfolio tables.
do $$
declare
  t text;
begin
  foreach t in array array[
    'entities', 'entity_partners', 'properties', 'units', 'tenants', 'vendors',
    'leases', 'lease_tenants', 'lease_recurring_charges', 'gl_accounts'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_workspace_member(workspace_id))',
                   t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.is_workspace_writer(workspace_id))',
                   t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.is_workspace_writer(workspace_id)) with check (public.is_workspace_writer(workspace_id))',
                   t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.is_workspace_writer(workspace_id))',
                   t || '_delete', t);
  end loop;
end $$;

-- Ledger: read for members, insert for writers, never update/delete.
alter table public.journal_entries enable row level security;
create policy journal_entries_select on public.journal_entries for select to authenticated
  using (public.is_workspace_member(workspace_id));
create policy journal_entries_insert on public.journal_entries for insert to authenticated
  with check (public.is_workspace_writer(workspace_id));

alter table public.journal_lines enable row level security;
create policy journal_lines_select on public.journal_lines for select to authenticated
  using (public.is_workspace_member(workspace_id));
create policy journal_lines_insert on public.journal_lines for insert to authenticated
  with check (public.is_workspace_writer(workspace_id));

-- Tenant portal read access.
create policy leases_tenant_select on public.leases for select to authenticated
  using (public.is_lease_tenant(id));
create policy tenants_self_select on public.tenants for select to authenticated
  using (user_id = auth.uid());
create policy lease_tenants_tenant_select on public.lease_tenants for select to authenticated
  using (public.is_lease_tenant(lease_id));
create policy journal_lines_tenant_select on public.journal_lines for select to authenticated
  using (lease_id is not null and public.is_lease_tenant(lease_id)
         and public.gl_account_system_key(gl_account_id) in ('accounts_receivable', 'security_deposits_held'));
create policy journal_entries_tenant_select on public.journal_entries for select to authenticated
  using (exists (select 1 from public.journal_lines l
                  where l.journal_entry_id = journal_entries.id and l.lease_id is not null and public.is_lease_tenant(l.lease_id)));
create policy gl_accounts_tenant_select on public.gl_accounts for select to authenticated
  using (system_key in ('accounts_receivable', 'security_deposits_held')
         and exists (select 1 from public.journal_lines l
                      where l.gl_account_id = gl_accounts.id and l.lease_id is not null and public.is_lease_tenant(l.lease_id)));

-- Lock down helper functions that bypass RLS.
revoke execute on function public.is_workspace_member(uuid) from anon;
revoke execute on function public.is_workspace_writer(uuid) from anon;
revoke execute on function public.is_lease_tenant(uuid) from anon;
revoke execute on function public.is_workspace_owner(uuid) from anon;
revoke execute on function public.gl_account_system_key(uuid) from anon;
