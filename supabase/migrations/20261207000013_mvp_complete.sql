-- MVP completion: richer property and tenant records, documents, tenant portal
-- access, online payments, lease documents with e-sign, notifications, state
-- rules with logged overrides, tenant screening (stub) and subscription billing.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- True for calls made with the service key (webhooks, scheduled jobs).
create or replace function private.is_service_role() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
                           (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')) = 'service_role', false)
$$;

-- The tenant record(s) of the signed-in user.
create or replace function private.my_tenant_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from public.tenants where user_id = auth.uid()
$$;

revoke execute on function private.is_service_role() from public, anon;
revoke execute on function private.my_tenant_ids() from public, anon;
grant execute on function private.is_service_role(), private.my_tenant_ids() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Property details
-- ---------------------------------------------------------------------------
alter table public.properties
  add column year_built            smallint check (year_built between 1700 and 2100),
  add column square_feet           integer check (square_feet > 0),
  add column parcel_number         text,
  add column mortgage_lender       text,
  add column mortgage_payment_cents bigint check (mortgage_payment_cents >= 0),
  add column mortgage_balance_cents bigint check (mortgage_balance_cents >= 0),
  add column mortgage_rate_bp      integer check (mortgage_rate_bp between 0 and 5000),
  add column mortgage_maturity_date date,
  add column insurance_carrier     text,
  add column insurance_policy_number text,
  add column insurance_premium_cents bigint check (insurance_premium_cents >= 0),
  add column insurance_renewal_date date,
  add column property_tax_annual_cents bigint check (property_tax_annual_cents >= 0),
  add column property_tax_due_date date,
  add column hoa_name              text,
  add column hoa_dues_cents        bigint check (hoa_dues_cents >= 0),
  add column hoa_contact           text,
  add column city_rules_note       text,
  add column notes                 text;

alter table public.units
  add column notes text;

create table public.property_utilities (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  property_id   uuid not null,
  unit_id       uuid,
  utility       text not null check (utility in ('electric', 'gas', 'water', 'sewer', 'trash', 'internet', 'cable', 'other')),
  provider      text,
  account_number text,
  paid_by       text not null default 'tenant' check (paid_by in ('owner', 'tenant', 'shared')),
  notes         text,
  created_at    timestamptz not null default now(),
  foreign key (property_id, workspace_id) references public.properties (id, workspace_id) on delete cascade,
  foreign key (unit_id, workspace_id) references public.units (id, workspace_id) on delete cascade
);

create table public.property_assets (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  property_id   uuid not null,
  unit_id       uuid,
  kind          text not null default 'appliance' check (kind in ('appliance', 'system', 'fixture', 'other')),
  name          text not null check (length(trim(name)) > 0),
  brand         text,
  model         text,
  serial_number text,
  installed_on  date,
  warranty_provider text,
  warranty_expires date,
  notes         text,
  created_at    timestamptz not null default now(),
  foreign key (property_id, workspace_id) references public.properties (id, workspace_id) on delete cascade,
  foreign key (unit_id, workspace_id) references public.units (id, workspace_id) on delete cascade
);

-- Keys, lockbox and gate codes. Readable by owners, admins and bookkeepers
-- only (never viewers or tenants).
create table public.property_access (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  property_id   uuid not null,
  unit_id       uuid,
  label         text not null check (length(trim(label)) > 0),
  secret        text,
  notes         text,
  created_at    timestamptz not null default now(),
  foreign key (property_id, workspace_id) references public.properties (id, workspace_id) on delete cascade,
  foreign key (unit_id, workspace_id) references public.units (id, workspace_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Tenant details
-- ---------------------------------------------------------------------------
alter table public.tenants
  add column alt_phone          text,
  add column preferred_contact  text not null default 'email' check (preferred_contact in ('email', 'phone', 'text')),
  add column date_of_birth      date,
  -- Only the last 4 characters of an ID are ever stored.
  add column id_type            text check (id_type in ('ssn', 'itin', 'drivers_license', 'passport', 'other')),
  add column id_last4           text check (id_last4 ~ '^[0-9A-Za-z]{4}$'),
  add column employer           text,
  add column job_title          text,
  add column employer_phone     text,
  add column monthly_income_cents bigint check (monthly_income_cents >= 0),
  add column employment_start   date,
  add column emergency_name     text,
  add column emergency_phone    text,
  add column emergency_relationship text,
  add column forwarding_address text,
  add column notes              text;

create table public.lease_occupants (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  lease_id      uuid not null,
  name          text not null check (length(trim(name)) > 0),
  relationship  text,
  date_of_birth date,
  created_at    timestamptz not null default now(),
  foreign key (lease_id, workspace_id) references public.leases (id, workspace_id) on delete cascade
);

create table public.tenant_vehicles (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  tenant_id     uuid not null,
  make          text,
  model         text,
  year          smallint check (year between 1900 and 2100),
  color         text,
  plate         text,
  plate_state   char(2),
  parking_spot  text,
  created_at    timestamptz not null default now(),
  foreign key (tenant_id, workspace_id) references public.tenants (id, workspace_id) on delete cascade
);

create table public.tenant_pets (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  tenant_id     uuid not null,
  name          text,
  kind          text not null default 'dog' check (kind in ('dog', 'cat', 'bird', 'fish', 'reptile', 'other')),
  breed         text,
  weight_lbs    numeric(5, 1) check (weight_lbs >= 0),
  is_assistance_animal boolean not null default false,
  vaccinated    boolean,
  notes         text,
  created_at    timestamptz not null default now(),
  foreign key (tenant_id, workspace_id) references public.tenants (id, workspace_id) on delete cascade
);

-- Communication log.
create table public.communications (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  tenant_id     uuid,
  property_id   uuid,
  channel       text not null default 'call' check (channel in ('call', 'email', 'text', 'letter', 'in_person', 'portal', 'other')),
  direction     text not null default 'outbound' check (direction in ('inbound', 'outbound')),
  subject       text,
  body          text,
  occurred_at   timestamptz not null default now(),
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  foreign key (tenant_id, workspace_id) references public.tenants (id, workspace_id) on delete cascade,
  foreign key (property_id, workspace_id) references public.properties (id, workspace_id) on delete cascade,
  check (tenant_id is not null or property_id is not null)
);
create index communications_tenant_idx on public.communications (tenant_id, occurred_at desc);

-- ---------------------------------------------------------------------------
-- Documents (files in the private "documents" bucket under <workspace_id>/...)
-- ---------------------------------------------------------------------------
create table public.documents (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  property_id   uuid,
  unit_id       uuid,
  lease_id      uuid,
  tenant_id     uuid,
  category      text not null default 'other' check (category in
                  ('lease', 'notice', 'insurance', 'inspection', 'photo', 'receipt', 'identification', 'tax', 'mortgage', 'warranty', 'other')),
  name          text not null check (length(trim(name)) > 0),
  storage_path  text not null unique,
  content_type  text,
  size_bytes    bigint check (size_bytes >= 0),
  visible_to_tenant boolean not null default false,
  uploaded_by   uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  foreign key (property_id, workspace_id) references public.properties (id, workspace_id) on delete cascade,
  foreign key (unit_id, workspace_id) references public.units (id, workspace_id) on delete cascade,
  foreign key (lease_id, workspace_id) references public.leases (id, workspace_id) on delete cascade,
  foreign key (tenant_id, workspace_id) references public.tenants (id, workspace_id) on delete cascade,
  check (storage_path like workspace_id::text || '/%')
);
create index documents_property_idx on public.documents (property_id);
create index documents_lease_idx on public.documents (lease_id);
create index documents_tenant_idx on public.documents (tenant_id);

-- ---------------------------------------------------------------------------
-- Billing (owner subscription) and payment settings
-- ---------------------------------------------------------------------------
alter table public.workspaces
  add column billing_mode          text not null default 'sandbox' check (billing_mode in ('sandbox', 'live')),
  add column billing_interval      text not null default 'month' check (billing_interval in ('month', 'year')),
  add column subscription_status   text not null default 'trialing'
                                   check (subscription_status in ('trialing', 'active', 'past_due', 'canceled', 'incomplete')),
  add column trial_ends_at         timestamptz default (now() + interval '14 days'),
  add column current_period_end    timestamptz,
  add column stripe_customer_id    text,
  add column stripe_subscription_id text;

-- Plan and billing fields change only through billing (service key) or the
-- sandbox function below, never by a direct update from the app.
create or replace function public.guard_workspace_billing() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' and (
       new.plan is distinct from old.plan or new.billing_mode is distinct from old.billing_mode
    or new.billing_interval is distinct from old.billing_interval
    or new.subscription_status is distinct from old.subscription_status
    or new.trial_ends_at is distinct from old.trial_ends_at or new.current_period_end is distinct from old.current_period_end
    or new.stripe_customer_id is distinct from old.stripe_customer_id
    or new.stripe_subscription_id is distinct from old.stripe_subscription_id) then
    raise exception 'Plan and billing details change through billing only' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
create trigger workspaces_guard_billing before update on public.workspaces
  for each row execute function public.guard_workspace_billing();

-- Test-mode plan switch for owners while billing is in sandbox mode.
create or replace function public.sandbox_change_plan(p_workspace_id uuid, p_plan text, p_interval text default 'month')
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not private.is_workspace_owner(p_workspace_id) then
    raise exception 'Only the workspace owner can change the plan' using errcode = 'insufficient_privilege';
  end if;
  if (select billing_mode from public.workspaces where id = p_workspace_id) <> 'sandbox' then
    raise exception 'Billing is live; change the plan through checkout' using errcode = 'insufficient_privilege';
  end if;
  update public.workspaces
     set plan = p_plan, billing_interval = coalesce(p_interval, 'month'), subscription_status = 'active',
         current_period_end = now() + case when p_interval = 'year' then interval '1 year' else interval '1 month' end
   where id = p_workspace_id;
end $$;

-- Where each owner's rent and deposits land. We record it; we never hold funds.
alter table public.entities
  add column payout_account_label  text,
  add column deposit_account_label text,
  add column moov_account_id       text;

-- ---------------------------------------------------------------------------
-- Tenant portal access
-- ---------------------------------------------------------------------------
-- Links the signed-in user to tenant records with the same confirmed email.
create or replace function public.claim_tenant_access() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_email text;
  v_count integer;
begin
  if auth.uid() is null then return 0; end if;
  select lower(email) into v_email from auth.users where id = auth.uid();
  if v_email is null then return 0; end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'auth' and table_name = 'users' and column_name = 'email_confirmed_at') then
    execute 'select lower(email) from auth.users where id = $1 and email_confirmed_at is not null'
      into v_email using auth.uid();
    if v_email is null then return 0; end if;
  end if;
  update public.tenants set user_id = auth.uid()
   where user_id is null and lower(email) = v_email;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- What a tenant sees about their own leases (they can't read properties).
create or replace function public.my_leases()
returns table (
  lease_id uuid, workspace_id uuid, status text, start_date date, end_date date,
  rent_cents bigint, rent_due_day smallint, deposit_cents bigint,
  unit_label text, property_name text, address text, owner_name text,
  balance_due_cents bigint, deposit_held_cents bigint, payments_mode text
)
language sql stable security definer set search_path = public as $$
  select le.id, le.workspace_id, le.status, le.start_date, le.end_date,
         le.rent_cents, le.rent_due_day, le.deposit_cents,
         u.label, p.name,
         concat_ws(', ', p.address_line1, p.address_line2, p.city, p.state || ' ' || p.postal_code),
         e.name,
         coalesce((select sum(l.debit_cents - l.credit_cents) from public.journal_lines l
                    join public.gl_accounts a on a.id = l.gl_account_id
                   where l.lease_id = le.id and a.system_key = 'accounts_receivable'), 0)::bigint,
         coalesce((select sum(l.credit_cents - l.debit_cents) from public.journal_lines l
                    join public.gl_accounts a on a.id = l.gl_account_id
                   where l.lease_id = le.id and a.system_key = 'security_deposits_held'), 0)::bigint,
         w.billing_mode
    from public.leases le
    join public.units u on u.id = le.unit_id
    join public.properties p on p.id = u.property_id
    join public.entities e on e.id = p.entity_id
    join public.workspaces w on w.id = le.workspace_id
   where le.status <> 'draft'
     and exists (select 1 from public.lease_tenants lt join public.tenants t on t.id = lt.tenant_id
                  where lt.lease_id = le.id and t.user_id = auth.uid())
$$;

-- ---------------------------------------------------------------------------
-- Online payments
-- ---------------------------------------------------------------------------
create table public.payments (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  lease_id      uuid not null,
  tenant_id     uuid,
  amount_cents  bigint not null check (amount_cents > 0),
  -- Convenience fee the tenant pays on top (cards only); never applied to the balance.
  fee_cents     bigint not null default 0 check (fee_cents >= 0),
  method        text not null check (method in ('ach', 'card')),
  provider      text not null default 'sandbox' check (provider in ('sandbox', 'moov', 'stripe')),
  provider_ref  text,
  status        text not null default 'pending' check (status in ('pending', 'processing', 'succeeded', 'failed', 'returned', 'canceled')),
  failure_reason text,
  journal_entry_id uuid references public.journal_entries (id),
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  settled_at    timestamptz,
  unique (provider, provider_ref),
  foreign key (lease_id, workspace_id) references public.leases (id, workspace_id) on delete restrict,
  foreign key (tenant_id, workspace_id) references public.tenants (id, workspace_id) on delete restrict
);
create index payments_lease_idx on public.payments (lease_id, created_at desc);

-- Marks a payment paid and posts it to the ledger (DR payments in transit,
-- CR the tenant's receivable). The service key may settle any payment; in
-- sandbox mode the paying tenant or an owner may settle a sandbox payment.
create or replace function public.settle_payment(p_payment_id uuid, p_provider_ref text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  p public.payments%rowtype;
  v_entity uuid; v_property uuid; v_unit uuid; v_entry uuid;
begin
  select * into p from public.payments where id = p_payment_id for update;
  if not found then raise exception 'Payment not found'; end if;
  if p.status = 'succeeded' then return p.journal_entry_id; end if;
  if p.status in ('failed', 'returned', 'canceled') then raise exception 'Payment is %', p.status; end if;
  if not private.is_service_role() then
    if p.provider <> 'sandbox'
       or (select billing_mode from public.workspaces where id = p.workspace_id) <> 'sandbox'
       or not (private.is_workspace_writer(p.workspace_id)
               or exists (select 1 from public.tenants t where t.id = p.tenant_id and t.user_id = auth.uid())) then
      raise exception 'Not allowed to settle this payment' using errcode = 'insufficient_privilege';
    end if;
  end if;

  select pr.entity_id, pr.id, u.id into v_entity, v_property, v_unit
    from public.leases le join public.units u on u.id = le.unit_id join public.properties pr on pr.id = u.property_id
   where le.id = p.lease_id;

  v_entry := public.post_journal_entry(
    v_entity, current_date, 'payment',
    jsonb_build_array(
      jsonb_build_object('account', 'payments_in_transit', 'debit_cents', p.amount_cents, 'property_id', v_property),
      jsonb_build_object('account', 'accounts_receivable', 'credit_cents', p.amount_cents,
                         'property_id', v_property, 'unit_id', v_unit, 'lease_id', p.lease_id, 'tenant_id', p.tenant_id)),
    upper(p.method) || ' payment (online)', p.id, 'payment:' || p.id);

  update public.payments
     set status = 'succeeded', settled_at = now(), journal_entry_id = v_entry,
         provider_ref = coalesce(p_provider_ref, provider_ref)
   where id = p.id;
  return v_entry;
end $$;

create or replace function public.fail_payment(p_payment_id uuid, p_reason text, p_status text default 'failed')
returns void
language plpgsql security definer set search_path = public as $$
declare p public.payments%rowtype;
begin
  select * into p from public.payments where id = p_payment_id for update;
  if not found then raise exception 'Payment not found'; end if;
  if not private.is_service_role() and not (p.provider = 'sandbox' and private.is_workspace_writer(p.workspace_id)) then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_status not in ('failed', 'returned', 'canceled') then raise exception 'Bad status'; end if;
  -- A returned payment that was already posted is reversed in the ledger.
  if p.journal_entry_id is not null then
    perform public.reverse_journal_entry(p.journal_entry_id, current_date, 'Payment ' || p_status || ': ' || coalesce(p_reason, ''));
  end if;
  update public.payments set status = p_status, failure_reason = p_reason where id = p.id;
end $$;

-- ---------------------------------------------------------------------------
-- Lease documents and e-signatures
-- ---------------------------------------------------------------------------
create table public.lease_templates (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  name          text not null check (length(trim(name)) > 0),
  state         char(2),
  body          text not null check (length(trim(body)) > 0),
  archived_at   timestamptz,
  created_at    timestamptz not null default now()
);

create table public.lease_documents (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  lease_id      uuid not null,
  template_id   uuid references public.lease_templates (id) on delete set null,
  title         text not null check (length(trim(title)) > 0),
  body          text not null,
  body_sha256   text not null default '',
  status        text not null default 'draft' check (status in ('draft', 'sent', 'signed', 'void')),
  sent_at       timestamptz,
  completed_at  timestamptz,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (lease_id, workspace_id) references public.leases (id, workspace_id) on delete cascade
);

create or replace function public.lease_documents_guard() returns trigger
language plpgsql set search_path = public, extensions as $$
begin
  if tg_op = 'UPDATE' and old.status <> 'draft' and (new.body is distinct from old.body or new.title is distinct from old.title) then
    raise exception 'A sent document can''t be edited; void it and send a new one' using errcode = 'check_violation';
  end if;
  if tg_op = 'UPDATE' and old.status in ('signed', 'void') and new.status is distinct from old.status then
    raise exception 'This document is already %', old.status using errcode = 'check_violation';
  end if;
  new.body_sha256 := encode(sha256(convert_to(new.title || E'\n' || new.body, 'UTF8')), 'hex');
  if new.status = 'sent' and new.sent_at is null then new.sent_at := now(); end if;
  return new;
end $$;
create trigger lease_documents_guard before insert or update on public.lease_documents
  for each row execute function public.lease_documents_guard();

create table public.lease_signatures (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  document_id   uuid not null,
  signer_kind   text not null check (signer_kind in ('owner', 'tenant')),
  tenant_id     uuid,
  user_id       uuid not null default auth.uid(),
  signed_name   text not null check (length(trim(signed_name)) > 1),
  consent       boolean not null check (consent),
  body_sha256   text not null default '',
  user_agent    text,
  ip_address    text,
  signed_at     timestamptz not null default now(),
  foreign key (document_id, workspace_id) references public.lease_documents (id, workspace_id) on delete cascade,
  foreign key (tenant_id, workspace_id) references public.tenants (id, workspace_id) on delete restrict,
  check ((signer_kind = 'tenant') = (tenant_id is not null))
);
create unique index lease_signatures_tenant_once on public.lease_signatures (document_id, tenant_id) where tenant_id is not null;
create unique index lease_signatures_owner_once on public.lease_signatures (document_id) where signer_kind = 'owner';

-- Stamps the exact text signed, and completes the document once the owner
-- and every tenant on the lease have signed.
create or replace function public.lease_signatures_apply() returns trigger
language plpgsql security definer set search_path = public as $$
declare d public.lease_documents%rowtype;
begin
  select * into d from public.lease_documents where id = new.document_id for update;
  if d.status <> 'sent' then
    raise exception 'This document is not open for signature' using errcode = 'check_violation';
  end if;
  if new.signer_kind = 'tenant' and not exists (
       select 1 from public.lease_tenants where lease_id = d.lease_id and tenant_id = new.tenant_id) then
    raise exception 'Signer is not a tenant on this lease' using errcode = 'check_violation';
  end if;
  new.body_sha256 := d.body_sha256;
  new.user_id := coalesce(auth.uid(), new.user_id);
  return new;
end $$;
create trigger lease_signatures_apply before insert on public.lease_signatures
  for each row execute function public.lease_signatures_apply();

create or replace function public.lease_signatures_complete() returns trigger
language plpgsql security definer set search_path = public as $$
declare d public.lease_documents%rowtype;
begin
  select * into d from public.lease_documents where id = new.document_id;
  if exists (select 1 from public.lease_signatures where document_id = d.id and signer_kind = 'owner')
     and not exists (select 1 from public.lease_tenants lt where lt.lease_id = d.lease_id
                      and not exists (select 1 from public.lease_signatures s
                                       where s.document_id = d.id and s.tenant_id = lt.tenant_id)) then
    update public.lease_documents set status = 'signed', completed_at = now() where id = d.id;
  end if;
  return null;
end $$;
create trigger lease_signatures_complete after insert on public.lease_signatures
  for each row execute function public.lease_signatures_complete();

-- ---------------------------------------------------------------------------
-- Notifications (in-app; email is sent by the app when a provider is set up)
-- ---------------------------------------------------------------------------
create table public.notifications (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  kind          text not null,
  title         text not null,
  body          text,
  link          text,
  dedupe_key    text,
  read_at       timestamptz,
  emailed_at    timestamptz,
  created_at    timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);

create or replace function private.notify(p_workspace_id uuid, p_user_id uuid, p_kind text, p_title text,
                                          p_body text, p_link text, p_dedupe text default null)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (workspace_id, user_id, kind, title, body, link, dedupe_key)
  select p_workspace_id, p_user_id, p_kind, p_title, p_body, p_link, p_dedupe
   where p_user_id is not null
  on conflict (user_id, dedupe_key) do nothing
$$;

create or replace function private.notify_owners(p_workspace_id uuid, p_kind text, p_title text, p_body text,
                                                 p_link text, p_dedupe text default null)
returns void language sql security definer set search_path = public as $$
  select private.notify(p_workspace_id, m.user_id, p_kind, p_title, p_body, p_link,
                        case when p_dedupe is null then null else p_dedupe end)
    from public.workspace_members m
   where m.workspace_id = p_workspace_id and m.role in ('owner', 'admin')
     and m.user_id is distinct from auth.uid()
$$;

create or replace function private.notify_lease_tenants(p_lease_id uuid, p_kind text, p_title text, p_body text,
                                                        p_link text, p_dedupe text default null)
returns void language sql security definer set search_path = public as $$
  select private.notify(t.workspace_id, t.user_id, p_kind, p_title, p_body, p_link, p_dedupe)
    from public.lease_tenants lt join public.tenants t on t.id = lt.tenant_id
   where lt.lease_id = p_lease_id and t.user_id is not null and t.user_id is distinct from auth.uid()
$$;

revoke execute on function private.notify(uuid, uuid, text, text, text, text, text) from public, anon, authenticated;
revoke execute on function private.notify_owners(uuid, text, text, text, text, text) from public, anon, authenticated;
revoke execute on function private.notify_lease_tenants(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function private.notify(uuid, uuid, text, text, text, text, text),
  private.notify_owners(uuid, text, text, text, text, text),
  private.notify_lease_tenants(uuid, text, text, text, text, text) to service_role;

create or replace function public.notify_on_maintenance() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.reported_by_tenant_id is not null then
    perform private.notify_owners(new.workspace_id, 'maintenance_new', 'New maintenance request: ' || new.title,
      coalesce(new.description, ''), '/app/maintenance/' || new.id);
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status and new.lease_id is not null then
    perform private.notify_lease_tenants(new.lease_id, 'maintenance_status',
      'Maintenance update: ' || new.title, 'Status is now ' || replace(new.status, '_', ' ') ||
      case when new.scheduled_for is not null and new.status = 'scheduled' then ' for ' || to_char(new.scheduled_for, 'Mon DD') else '' end,
      '/portal/maintenance/' || new.id);
  end if;
  return null;
end $$;
create trigger maintenance_requests_notify after insert or update of status on public.maintenance_requests
  for each row execute function public.notify_on_maintenance();

create or replace function public.notify_on_maintenance_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.maintenance_requests%rowtype;
begin
  select * into r from public.maintenance_requests where id = new.request_id;
  if new.visible_to_tenant and r.lease_id is not null then
    perform private.notify_lease_tenants(r.lease_id, 'maintenance_note', 'New note on: ' || r.title,
      left(new.body, 280), '/portal/maintenance/' || r.id);
  end if;
  return null;
end $$;
create trigger maintenance_updates_notify after insert on public.maintenance_updates
  for each row execute function public.notify_on_maintenance_update();

create or replace function public.notify_on_lease_document() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'sent' and (tg_op = 'INSERT' or old.status is distinct from 'sent') then
    perform private.notify_lease_tenants(new.lease_id, 'document_to_sign', 'Please review and sign: ' || new.title,
      'Your landlord sent a document for your signature.', '/portal/documents/' || new.id, 'sign:' || new.id);
  elsif new.status = 'signed' and tg_op = 'UPDATE' and old.status <> 'signed' then
    perform private.notify_owners(new.workspace_id, 'document_signed', 'Signed by everyone: ' || new.title,
      null, '/app/leases/' || new.lease_id || '/documents/' || new.id, 'signed:' || new.id);
  end if;
  return null;
end $$;
create trigger lease_documents_notify after insert or update of status on public.lease_documents
  for each row execute function public.notify_on_lease_document();

create or replace function public.notify_on_payment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status and new.status in ('succeeded', 'failed', 'returned') then
    perform private.notify_owners(new.workspace_id, 'payment_' || new.status,
      'Online payment ' || new.status || ': $' || to_char(new.amount_cents / 100.0, 'FM999,999,990.00'),
      coalesce(new.failure_reason, ''), '/app/leases/' || new.lease_id, 'payment:' || new.id || ':' || new.status);
    perform private.notify_lease_tenants(new.lease_id, 'payment_' || new.status,
      'Your payment ' || new.status || ': $' || to_char(new.amount_cents / 100.0, 'FM999,999,990.00'),
      coalesce(new.failure_reason, ''), '/portal', 'payment:' || new.id || ':' || new.status);
  end if;
  return null;
end $$;
create trigger payments_notify after update of status on public.payments
  for each row execute function public.notify_on_payment();

-- ---------------------------------------------------------------------------
-- State rules (data, reviewed by an attorney before launch) and overrides
-- ---------------------------------------------------------------------------
create table public.state_rules (
  id            uuid primary key default gen_random_uuid(),
  state         char(2) not null,
  city          text,
  rule_key      text not null check (rule_key in
                  ('deposit_max_months', 'deposit_return_days', 'deposit_interest', 'deposit_separate_account',
                   'late_fee_min_days_late', 'late_fee_max_pct', 'late_fee_max_cents')),
  value         numeric,
  summary       text not null,
  citation      text,
  effective_date date,
  last_reviewed date,
  reviewer      text,
  verify_locally boolean not null default true,
  unique (state, city, rule_key)
);

insert into public.state_rules (state, rule_key, value, summary, citation, last_reviewed) values
 ('CA', 'deposit_max_months', 1, 'Max 1 month''s rent (2 months for owners with 2 or fewer properties and 4 or fewer units).', 'Cal. Civ. Code 1950.5 (AB 12)', '2026-12-07'),
 ('CA', 'deposit_return_days', 21, 'Return within 21 days with an itemized statement; receipts for charges over $125.', 'Cal. Civ. Code 1950.5', '2026-12-07'),
 ('OR', 'deposit_return_days', 31, 'Return within 31 days with a written accounting.', 'ORS 90.300', '2026-12-07'),
 ('OR', 'late_fee_min_days_late', 4, 'No late fee until rent is 4 days late (charged on day 5).', 'ORS 90.260', '2026-12-07'),
 ('OR', 'late_fee_max_pct', 5, 'Up to 5% of rent per 5-day period, or a reasonable flat fee.', 'ORS 90.260', '2026-12-07'),
 ('WA', 'deposit_return_days', 30, 'Return within 30 days with an itemized statement and documents.', 'RCW 59.18.280', '2026-12-07'),
 ('WA', 'deposit_separate_account', 1, 'Hold in a WA trust account or with an escrow agent; tell the tenant where.', 'RCW 59.18.270', '2026-12-07'),
 ('WA', 'late_fee_min_days_late', 5, 'No late fee until rent is 5 days late.', 'RCW 59.18.170', '2026-12-07'),
 ('NY', 'deposit_max_months', 1, 'Max 1 month''s rent.', 'NY GOL 7-108', '2026-12-07'),
 ('NY', 'deposit_return_days', 14, 'Return within 14 days with an itemized statement or forfeit the right to keep any of it.', 'NY GOL 7-108', '2026-12-07'),
 ('NY', 'deposit_separate_account', 1, 'Never commingled; held in a NY bank with written notice of the bank.', 'NY GOL 7-103', '2026-12-07'),
 ('NY', 'deposit_interest', null, 'Buildings with 6+ units: interest-bearing account; tenant gets interest minus 1% admin fee.', 'NY GOL 7-103', '2026-12-07'),
 ('NY', 'late_fee_min_days_late', 5, 'No late fee before rent is 5 days late.', 'NY RPL 238-a', '2026-12-07'),
 ('NY', 'late_fee_max_pct', 5, 'Late fee capped at the lesser of $50 or 5% of monthly rent.', 'NY RPL 238-a', '2026-12-07'),
 ('NY', 'late_fee_max_cents', 5000, 'Late fee capped at the lesser of $50 or 5% of monthly rent.', 'NY RPL 238-a', '2026-12-07'),
 ('NJ', 'deposit_max_months', 1.5, 'Max 1.5 months'' rent.', 'N.J.S.A. 46:8-21.2', '2026-12-07'),
 ('NJ', 'deposit_return_days', 30, 'Return within 30 days (5 days after fire, flood or displacement).', 'N.J.S.A. 46:8-21.1', '2026-12-07'),
 ('NJ', 'deposit_separate_account', 1, 'Interest-bearing account at a NJ bank; notify the tenant of bank, type, rate and amount within 30 days.', 'N.J.S.A. 46:8-19', '2026-12-07'),
 ('NJ', 'deposit_interest', null, 'Pay or credit deposit interest annually.', 'N.J.S.A. 46:8-19', '2026-12-07'),
 ('MA', 'deposit_max_months', 1, 'Max 1 month''s rent (plus last month''s rent).', 'M.G.L. c.186 s.15B', '2026-12-07'),
 ('MA', 'deposit_return_days', 30, 'Return within 30 days with an itemized, sworn statement.', 'M.G.L. c.186 s.15B', '2026-12-07'),
 ('MA', 'deposit_separate_account', 1, 'Separate interest-bearing MA bank account; receipt with bank details within 30 days.', 'M.G.L. c.186 s.15B', '2026-12-07'),
 ('MA', 'deposit_interest', 5, 'Interest at 5% or the actual rate, paid yearly.', 'M.G.L. c.186 s.15B', '2026-12-07'),
 ('MA', 'late_fee_min_days_late', 30, 'No late fee until rent is 30 days late.', 'M.G.L. c.186 s.15B(1)(c)', '2026-12-07'),
 ('CT', 'deposit_max_months', 2, 'Max 2 months'' rent (1 month if the tenant is 62 or older).', 'C.G.S. 47a-21', '2026-12-07'),
 ('CT', 'deposit_return_days', 21, 'Return within 21 days with an itemized list.', 'C.G.S. 47a-21', '2026-12-07'),
 ('CT', 'deposit_separate_account', 1, 'Escrow account at a CT institution.', 'C.G.S. 47a-21', '2026-12-07'),
 ('CT', 'deposit_interest', 0.49, 'Interest at the Banking Commissioner''s rate (0.49% for 2026), paid each anniversary.', 'C.G.S. 47a-21', '2026-12-07'),
 ('CT', 'late_fee_min_days_late', 9, 'One fee per late payment, after a 9-day grace period.', 'C.G.S. 47a-15a', '2026-12-07'),
 ('CT', 'late_fee_max_pct', 5, 'Capped at the lesser of $5 per day up to $50, or 5% of the overdue rent.', 'C.G.S. 47a-15a', '2026-12-07'),
 ('CT', 'late_fee_max_cents', 5000, 'Capped at the lesser of $5 per day up to $50, or 5% of the overdue rent.', 'C.G.S. 47a-15a', '2026-12-07'),
 ('MD', 'deposit_max_months', 1, 'Max 1 month''s rent.', 'Md. Real Prop. 8-203', '2026-12-07'),
 ('MD', 'deposit_return_days', 45, 'Return within 45 days with an itemized list and documentation.', 'Md. Real Prop. 8-203', '2026-12-07'),
 ('MD', 'deposit_separate_account', 1, 'MD-branch escrow account within 30 days.', 'Md. Real Prop. 8-203', '2026-12-07'),
 ('MD', 'deposit_interest', 1.5, 'Simple interest at the greater of the 1-year Treasury rate or 1.5% (deposits of $50+ held 6+ months).', 'Md. Real Prop. 8-203', '2026-12-07'),
 ('MD', 'late_fee_max_pct', 5, 'Late fee capped at 5% of monthly rent.', 'Md. Real Prop. 8-208', '2026-12-07'),
 ('MN', 'deposit_return_days', 21, 'Return within 21 days with a written explanation of deductions.', 'Minn. Stat. 504B.178', '2026-12-07'),
 ('MN', 'deposit_interest', 1, 'Interest at 1% simple, paid at return.', 'Minn. Stat. 504B.178', '2026-12-07'),
 ('MN', 'late_fee_max_pct', 8, 'Late fee capped at 8% of the overdue rent, only if the lease says when it applies.', 'Minn. Stat. 504B.177', '2026-12-07'),
 ('IL', 'deposit_return_days', 45, '5+ units: return in 45 days or give an itemized list within 30. Chicago RLTO adds stricter rules.', '765 ILCS 710', '2026-12-07'),
 ('IL', 'deposit_interest', null, '25+ units must pay interest; Chicago requires interest at the city''s yearly rate.', '765 ILCS 715', '2026-12-07'),
 ('FL', 'deposit_return_days', 15, 'Return within 15 days if no claim, or send certified notice of intent to claim within 30 days.', 'Fla. Stat. 83.49', '2026-12-07'),
 ('FL', 'deposit_separate_account', 1, 'Separate FL account (or surety bond); written notice of where it''s held within 30 days.', 'Fla. Stat. 83.49', '2026-12-07');

create table public.compliance_acknowledgments (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  lease_id      uuid,
  property_id   uuid,
  state         char(2),
  rule_key      text not null,
  message       text not null,
  acknowledged_by uuid not null default auth.uid(),
  acknowledged_at timestamptz not null default now(),
  foreign key (lease_id, workspace_id) references public.leases (id, workspace_id) on delete cascade
);

-- Deposit tracking on the lease.
alter table public.leases
  add column deposit_held_at     text,
  add column deposit_returned_on date,
  add column move_out_date       date;

-- ---------------------------------------------------------------------------
-- Tenant screening (stub provider until a screening partner is chosen)
-- ---------------------------------------------------------------------------
create table public.screening_requests (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  tenant_id     uuid,
  property_id   uuid,
  applicant_name text not null check (length(trim(applicant_name)) > 0),
  applicant_email text,
  provider      text not null default 'sandbox',
  provider_ref  text,
  status        text not null default 'requested' check (status in ('requested', 'in_progress', 'completed', 'canceled')),
  credit_score  integer check (credit_score between 300 and 850),
  recommendation text check (recommendation in ('accept', 'conditional', 'decline')),
  summary       text,
  requested_by  uuid default auth.uid(),
  requested_at  timestamptz not null default now(),
  completed_at  timestamptz,
  foreign key (tenant_id, workspace_id) references public.tenants (id, workspace_id) on delete set null (tenant_id),
  foreign key (property_id, workspace_id) references public.properties (id, workspace_id) on delete set null (property_id)
);

-- ---------------------------------------------------------------------------
-- Row level security and grants
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  -- Member read, writer write.
  foreach t in array array['property_utilities', 'property_assets', 'lease_occupants', 'tenant_vehicles', 'tenant_pets',
                           'communications', 'documents', 'lease_templates', 'lease_documents', 'screening_requests'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.is_workspace_member(workspace_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (private.is_workspace_writer(workspace_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (private.is_workspace_writer(workspace_id)) with check (private.is_workspace_writer(workspace_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (private.is_workspace_writer(workspace_id))', t || '_delete', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t);
  end loop;
end $$;

-- Access codes: writers only, even for reading.
alter table public.property_access enable row level security;
create policy property_access_all on public.property_access for all to authenticated
  using (private.is_workspace_writer(workspace_id)) with check (private.is_workspace_writer(workspace_id));
grant select, insert, update, delete on public.property_access to authenticated, service_role;

-- Tenants: shared documents and documents to sign.
create policy documents_tenant_select on public.documents for select to authenticated
  using (visible_to_tenant and (
          (lease_id is not null and private.is_lease_tenant(lease_id))
       or (tenant_id is not null and tenant_id in (select private.my_tenant_ids()))));
create policy lease_documents_tenant_select on public.lease_documents for select to authenticated
  using (status <> 'draft' and private.is_lease_tenant(lease_id));

alter table public.lease_signatures enable row level security;
create policy lease_signatures_member_select on public.lease_signatures for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy lease_signatures_tenant_select on public.lease_signatures for select to authenticated
  using (exists (select 1 from public.lease_documents d where d.id = document_id and d.status <> 'draft'
                   and private.is_lease_tenant(d.lease_id)));
create policy lease_signatures_owner_insert on public.lease_signatures for insert to authenticated
  with check (signer_kind = 'owner' and private.is_workspace_writer(workspace_id));
create policy lease_signatures_tenant_insert on public.lease_signatures for insert to authenticated
  with check (signer_kind = 'tenant' and tenant_id in (select private.my_tenant_ids()));
grant select, insert on public.lease_signatures to authenticated;
grant select, insert, update, delete on public.lease_signatures to service_role;

-- Tenants may update only their own contact details' read flags elsewhere; notifications are per user.
alter table public.notifications enable row level security;
create policy notifications_own_select on public.notifications for select to authenticated using (user_id = auth.uid());
create policy notifications_own_update on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant select, insert, update, delete on public.notifications to service_role;

alter table public.payments enable row level security;
create policy payments_member_select on public.payments for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy payments_tenant_select on public.payments for select to authenticated
  using (private.is_lease_tenant(lease_id));
create policy payments_tenant_insert on public.payments for insert to authenticated
  with check (status = 'pending' and journal_entry_id is null and private.is_lease_tenant(lease_id)
              and tenant_id in (select private.my_tenant_ids()));
create policy payments_writer_insert on public.payments for insert to authenticated
  with check (status = 'pending' and journal_entry_id is null and private.is_workspace_writer(workspace_id));
grant select, insert on public.payments to authenticated;
grant select, insert, update, delete on public.payments to service_role;

alter table public.state_rules enable row level security;
create policy state_rules_read on public.state_rules for select to authenticated using (true);
grant select on public.state_rules to authenticated;
grant select, insert, update, delete on public.state_rules to service_role;

alter table public.compliance_acknowledgments enable row level security;
create policy compliance_ack_select on public.compliance_acknowledgments for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy compliance_ack_insert on public.compliance_acknowledgments for insert to authenticated
  with check (private.is_workspace_writer(workspace_id) and acknowledged_by = auth.uid());
grant select, insert on public.compliance_acknowledgments to authenticated;
grant select, insert, update, delete on public.compliance_acknowledgments to service_role;

-- Tenants can add photos to their own maintenance requests.
create policy maintenance_photos_tenant_insert on public.maintenance_photos for insert to authenticated
  with check (exists (select 1 from public.maintenance_requests r
                       where r.id = request_id and r.workspace_id = maintenance_photos.workspace_id
                         and r.lease_id is not null and private.is_lease_tenant(r.lease_id)));
create policy maintenance_photos_tenant_select on public.maintenance_photos for select to authenticated
  using (exists (select 1 from public.maintenance_requests r
                  where r.id = request_id and r.lease_id is not null and private.is_lease_tenant(r.lease_id)));

-- Functions callable from the app.
revoke execute on function public.claim_tenant_access(), public.my_leases(),
  public.sandbox_change_plan(uuid, text, text), public.settle_payment(uuid, text),
  public.fail_payment(uuid, text, text) from public, anon;
grant execute on function public.claim_tenant_access(), public.my_leases(),
  public.sandbox_change_plan(uuid, text, text), public.settle_payment(uuid, text),
  public.fail_payment(uuid, text, text) to authenticated, service_role;
-- Trigger functions are never called directly.
revoke execute on function public.guard_workspace_billing(), public.lease_documents_guard(),
  public.lease_signatures_apply(), public.lease_signatures_complete(), public.notify_on_maintenance(),
  public.notify_on_maintenance_update(), public.notify_on_lease_document(), public.notify_on_payment()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Storage: private "documents" bucket, files under <workspace_id>/...
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('documents', 'documents', false, 26214400)
    on conflict (id) do nothing;

    execute $p$create policy documents_read on storage.objects for select to authenticated
      using (bucket_id = 'documents' and (
        private.is_workspace_member(((storage.foldername(name))[1])::uuid)
        or exists (select 1 from public.documents d where d.storage_path = objects.name)))$p$;
    execute $p$create policy documents_upload on storage.objects for insert to authenticated
      with check (bucket_id = 'documents' and private.is_workspace_writer(((storage.foldername(name))[1])::uuid))$p$;
    execute $p$create policy documents_remove on storage.objects for delete to authenticated
      using (bucket_id = 'documents' and private.is_workspace_writer(((storage.foldername(name))[1])::uuid))$p$;

    -- Tenants upload photos under <workspace_id>/<request_id>/ for their own requests.
    execute $p$create policy maintenance_photos_tenant_upload on storage.objects for insert to authenticated
      with check (bucket_id = 'maintenance-photos' and exists (
        select 1 from public.maintenance_requests r
         where r.id::text = (storage.foldername(objects.name))[2] and r.workspace_id::text = (storage.foldername(objects.name))[1]
           and r.lease_id is not null and private.is_lease_tenant(r.lease_id)))$p$;
    execute $p$create policy maintenance_photos_tenant_read on storage.objects for select to authenticated
      using (bucket_id = 'maintenance-photos' and exists (
        select 1 from public.maintenance_photos ph join public.maintenance_requests r on r.id = ph.request_id
         where ph.storage_path = objects.name and r.lease_id is not null and private.is_lease_tenant(r.lease_id)))$p$;
  end if;
end $$;
