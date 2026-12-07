-- Maintenance: requests from owners or tenants, a running log, photos in
-- private storage, an assigned vendor, and costs that post to the ledger
-- (paid now as an expense, or entered as a bill).

create table public.maintenance_requests (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  entity_id     uuid not null,
  property_id   uuid not null,
  unit_id       uuid,
  lease_id      uuid references public.leases (id),
  reported_by_tenant_id uuid references public.tenants (id),
  title         text not null check (length(trim(title)) > 0),
  description   text,
  category      text not null default 'general' check (category in
                  ('general', 'plumbing', 'electrical', 'hvac', 'appliance', 'pest', 'roof', 'landscaping', 'cleaning', 'safety')),
  priority      text not null default 'normal' check (priority in ('low', 'normal', 'high', 'emergency')),
  status        text not null default 'new' check (status in ('new', 'scheduled', 'in_progress', 'waiting', 'completed', 'canceled')),
  vendor_id     uuid,
  scheduled_for date,
  entry_permitted boolean not null default false,
  completed_on  date,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (entity_id, workspace_id) references public.entities (id, workspace_id) on delete restrict,
  foreign key (property_id, workspace_id) references public.properties (id, workspace_id) on delete restrict,
  foreign key (unit_id, workspace_id) references public.units (id, workspace_id) on delete restrict,
  foreign key (vendor_id, workspace_id) references public.vendors (id, workspace_id) on delete restrict,
  check (status <> 'completed' or completed_on is not null)
);

create index maintenance_requests_open_idx on public.maintenance_requests (workspace_id, status);
create index maintenance_requests_property_idx on public.maintenance_requests (property_id);
create index maintenance_requests_vendor_idx on public.maintenance_requests (vendor_id) where vendor_id is not null;

-- Keep unit, property and entity in step with the lease and property, and
-- stamp updates. Security definer so tenant-submitted requests (tenants
-- cannot read properties) still resolve their property and owner.
create or replace function public.maintenance_set_derived() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.lease_id is not null then
    select le.unit_id, u.property_id into new.unit_id, new.property_id
      from public.leases le join public.units u on u.id = le.unit_id
     where le.id = new.lease_id and le.workspace_id = new.workspace_id;
    if new.unit_id is null then
      raise exception 'Lease not found in this workspace' using errcode = 'check_violation';
    end if;
  end if;
  select entity_id into new.entity_id from public.properties
   where id = new.property_id and workspace_id = new.workspace_id;
  if new.unit_id is not null and not exists (
       select 1 from public.units where id = new.unit_id and property_id = new.property_id) then
    raise exception 'Unit does not belong to this property' using errcode = 'check_violation';
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger maintenance_requests_derived
  before insert or update of property_id, unit_id, lease_id, status, vendor_id, scheduled_for, priority, title, description
  on public.maintenance_requests
  for each row execute function public.maintenance_set_derived();

create table public.maintenance_updates (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  request_id   uuid not null,
  body         text not null check (length(trim(body)) > 0),
  visible_to_tenant boolean not null default true,
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  foreign key (request_id, workspace_id) references public.maintenance_requests (id, workspace_id) on delete cascade
);
create index maintenance_updates_request_idx on public.maintenance_updates (request_id, created_at);

create table public.maintenance_photos (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  request_id   uuid not null,
  storage_path text not null unique,
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  foreign key (request_id, workspace_id) references public.maintenance_requests (id, workspace_id) on delete cascade
);

-- Expose the entry's source (e.g. the maintenance request) on ledger lines.
create or replace view public.ledger_lines
with (security_invoker = true) as
select
  l.id,
  l.workspace_id,
  l.entity_id,
  e.id           as journal_entry_id,
  e.entry_date,
  e.source_type,
  e.memo         as entry_memo,
  coalesce(l.memo, e.memo) as description,
  a.id           as gl_account_id,
  a.code         as account_code,
  a.name         as account_name,
  a.account_type,
  a.is_bank_account,
  a.schedule_e_line,
  l.debit_cents,
  l.credit_cents,
  l.property_id,
  l.vendor_id,
  l.lease_id,
  e.reverses_entry_id,
  e.created_at,
  e.source_id
from public.journal_lines l
join public.journal_entries e on e.id = l.journal_entry_id
join public.gl_accounts a on a.id = l.gl_account_id;

-- Costs: bills can point at the job; direct expenses use journal_entries.source_id.
alter table public.bills add column maintenance_request_id uuid references public.maintenance_requests (id);

alter table public.maintenance_requests enable row level security;
alter table public.maintenance_updates enable row level security;
alter table public.maintenance_photos enable row level security;

create policy maintenance_requests_member_select on public.maintenance_requests for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy maintenance_requests_writer_insert on public.maintenance_requests for insert to authenticated
  with check (private.is_workspace_writer(workspace_id));
create policy maintenance_requests_writer_update on public.maintenance_requests for update to authenticated
  using (private.is_workspace_writer(workspace_id)) with check (private.is_workspace_writer(workspace_id));
-- Tenants see and open requests for their own lease (tenant portal).
create policy maintenance_requests_tenant_select on public.maintenance_requests for select to authenticated
  using (lease_id is not null and private.is_lease_tenant(lease_id));
create policy maintenance_requests_tenant_insert on public.maintenance_requests for insert to authenticated
  with check (lease_id is not null and private.is_lease_tenant(lease_id) and status = 'new' and vendor_id is null);

create policy maintenance_updates_member_select on public.maintenance_updates for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy maintenance_updates_writer_insert on public.maintenance_updates for insert to authenticated
  with check (private.is_workspace_writer(workspace_id));
create policy maintenance_updates_tenant_select on public.maintenance_updates for select to authenticated
  using (visible_to_tenant and exists (select 1 from public.maintenance_requests r
          where r.id = request_id and r.lease_id is not null and private.is_lease_tenant(r.lease_id)));

create policy maintenance_photos_member_select on public.maintenance_photos for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy maintenance_photos_writer_insert on public.maintenance_photos for insert to authenticated
  with check (private.is_workspace_writer(workspace_id));
create policy maintenance_photos_writer_delete on public.maintenance_photos for delete to authenticated
  using (private.is_workspace_writer(workspace_id));

grant select, insert, update on public.maintenance_requests to authenticated;
grant select, insert on public.maintenance_updates to authenticated;
grant select, insert, delete on public.maintenance_photos to authenticated;
grant select, insert, update, delete on public.maintenance_requests, public.maintenance_updates, public.maintenance_photos to service_role;

revoke execute on function public.maintenance_set_derived() from public, anon, authenticated;

-- Photo storage: private bucket, files under <workspace_id>/<request_id>/...
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('maintenance-photos', 'maintenance-photos', false, 10485760,
            array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
    on conflict (id) do nothing;

    execute $p$create policy maintenance_photos_read on storage.objects for select to authenticated
      using (bucket_id = 'maintenance-photos' and private.is_workspace_member(((storage.foldername(name))[1])::uuid))$p$;
    execute $p$create policy maintenance_photos_upload on storage.objects for insert to authenticated
      with check (bucket_id = 'maintenance-photos' and private.is_workspace_writer(((storage.foldername(name))[1])::uuid))$p$;
    execute $p$create policy maintenance_photos_remove on storage.objects for delete to authenticated
      using (bucket_id = 'maintenance-photos' and private.is_workspace_writer(((storage.foldername(name))[1])::uuid))$p$;
  end if;
end $$;
