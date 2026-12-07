-- Rental applications and paid tenant screening.
--
-- Owners share an application link per unit. Applicants (not signed in) fill
-- in the form through security-definer functions, never by writing tables
-- directly. Owners review, decide, and can order a paid screening report,
-- charged to them per screening. The screening partner (TransUnion) collects
-- the full SSN and verifies identity; we store only the last 4 digits.
--
-- What each screening costs Motion PMG and the margin it keeps live in
-- screening_charges, which only the service role can read.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- 64 hex characters (two v4 UUIDs, ~244 random bits). No extension needed.
create or replace function private.random_token() returns text
language sql volatile as $$
  select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
$$;

-- ---------------------------------------------------------------------------
-- Application links
-- ---------------------------------------------------------------------------
create table public.application_links (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  property_id   uuid not null,
  unit_id       uuid,
  token         text not null unique default private.random_token(),
  title         text,
  rent_cents    bigint check (rent_cents >= 0),
  is_open       boolean not null default true,
  created_at    timestamptz not null default now(),
  closed_at     timestamptz,
  unique (id, workspace_id),
  foreign key (property_id, workspace_id) references public.properties (id, workspace_id) on delete cascade,
  foreign key (unit_id, workspace_id) references public.units (id, workspace_id) on delete cascade
);
create index application_links_workspace_idx on public.application_links (workspace_id);

-- ---------------------------------------------------------------------------
-- Applications
-- ---------------------------------------------------------------------------
create table public.rental_applications (
  id                   uuid primary key default gen_random_uuid(),
  workspace_id         uuid not null references public.workspaces (id) on delete cascade,
  link_id              uuid,
  property_id          uuid not null,
  unit_id              uuid,
  status               text not null default 'submitted'
                         check (status in ('submitted', 'info_requested', 'approved', 'denied', 'withdrawn')),
  first_name           text not null check (length(trim(first_name)) between 1 and 80),
  last_name            text not null check (length(trim(last_name)) between 1 and 80),
  email                text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 200),
  phone                text check (length(phone) <= 30),
  date_of_birth        date,
  -- Only the last 4 digits. The screening partner collects the full number itself.
  ssn_last4            text check (ssn_last4 ~ '^[0-9]{4}$'),
  desired_move_in      date,
  monthly_income_cents bigint check (monthly_income_cents >= 0),
  current_address      text check (length(current_address) <= 300),
  -- residences, employment, references, occupants, pets, vehicles, notes.
  details              jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object' and pg_column_size(details) < 65536),
  -- Applicant authorization for a consumer report (FCRA permissible purpose).
  consent_name         text not null check (length(trim(consent_name)) between 2 and 160),
  consent_version      text not null,
  consent_at           timestamptz not null default now(),
  consent_ip           text,
  consent_user_agent   text,
  -- Unguessable key that lets the applicant check status and upload documents.
  access_key           text not null default private.random_token(),
  submitted_at         timestamptz not null default now(),
  info_request         text check (length(info_request) <= 2000),
  info_requested_at    timestamptz,
  decided_at           timestamptz,
  decided_by           uuid references auth.users (id) on delete set null,
  decision_note        text check (length(decision_note) <= 2000),
  denial_reasons       text[],
  -- Approved, but with conditions such as a higher deposit or a cosigner.
  conditions           text check (length(conditions) <= 1000),
  -- Credit score key factors for the adverse action notice, copied from the report.
  score_key_factors    text check (length(score_key_factors) <= 1000),
  used_consumer_report boolean not null default false,
  adverse_notice_sent_at timestamptz,
  tenant_id            uuid,
  lease_id             uuid,
  unique (id, workspace_id),
  foreign key (link_id, workspace_id) references public.application_links (id, workspace_id) on delete set null (link_id),
  foreign key (property_id, workspace_id) references public.properties (id, workspace_id) on delete cascade,
  foreign key (unit_id, workspace_id) references public.units (id, workspace_id) on delete set null (unit_id),
  foreign key (tenant_id, workspace_id) references public.tenants (id, workspace_id) on delete set null (tenant_id),
  foreign key (lease_id, workspace_id) references public.leases (id, workspace_id) on delete set null (lease_id)
);
create index rental_applications_workspace_idx on public.rental_applications (workspace_id, submitted_at desc);
create index rental_applications_link_idx on public.rental_applications (link_id, submitted_at);

create table public.application_documents (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null,
  application_id uuid not null,
  name           text not null check (length(trim(name)) between 1 and 200),
  storage_path   text not null unique,
  size_bytes     bigint check (size_bytes >= 0),
  created_at     timestamptz not null default now(),
  check (storage_path like workspace_id::text || '/' || application_id::text || '/%'),
  foreign key (application_id, workspace_id) references public.rental_applications (id, workspace_id) on delete cascade
);
create index application_documents_app_idx on public.application_documents (application_id);

-- ---------------------------------------------------------------------------
-- Screening products, orders and Motion PMG's per-screening economics
-- ---------------------------------------------------------------------------
create table public.screening_products (
  key          text primary key,
  name         text not null,
  description  text not null,
  price_cents  integer not null check (price_cents > 0),   -- what the owner pays
  cost_cents   integer not null check (cost_cents >= 0),   -- what Motion PMG pays the bureau
  active       boolean not null default true,
  sort_order   smallint not null default 0
);
-- Placeholder prices and costs until the TransUnion partner agreement sets wholesale rates.
insert into public.screening_products (key, name, description, price_cents, cost_cents, sort_order) values
  ('basic',   'Credit',                    'Credit report and score.', 3500, 2500, 1),
  ('plus',    'Credit + criminal',         'Credit report, score and criminal history.', 4900, 4200, 2),
  ('premium', 'Credit + criminal + evictions', 'Credit, criminal history, eviction records and income insights.', 5900, 4900, 3);

alter table public.screening_requests
  add column application_id        uuid,
  add column product_key           text references public.screening_products (key),
  add column price_cents           integer check (price_cents >= 0),
  add column charge_status         text not null default 'unpaid'
                                     check (charge_status in ('unpaid', 'pending', 'paid', 'sandbox', 'failed', 'refunded')),
  add column stripe_checkout_id    text,
  add column stripe_payment_intent text,
  add column paid_at               timestamptz,
  add column provider_status       text,
  add column applicant_invited_at  timestamptz,
  add constraint screening_requests_app_fk foreign key (application_id, workspace_id)
    references public.rental_applications (id, workspace_id) on delete set null (application_id);
create index screening_requests_app_idx on public.screening_requests (application_id);

-- Service role only. One row per screening that was paid for (or run in sandbox).
create table public.screening_charges (
  id                    uuid primary key default gen_random_uuid(),
  screening_request_id  uuid not null unique references public.screening_requests (id) on delete restrict,
  workspace_id          uuid not null references public.workspaces (id) on delete cascade,
  product_key           text not null,
  price_cents           integer not null,
  cost_cents            integer not null,
  margin_cents          integer generated always as (price_cents - cost_cents) stored,
  mode                  text not null check (mode in ('sandbox', 'test', 'live')),
  status                text not null default 'paid' check (status in ('paid', 'refunded')),
  stripe_payment_intent text,
  created_at            timestamptz not null default now()
);

create view public.screening_margin_report with (security_invoker = true) as
select date_trunc('month', created_at)::date as month, mode, product_key,
       count(*) filter (where status = 'paid')                       as screenings,
       coalesce(sum(price_cents)  filter (where status = 'paid'), 0) as revenue_cents,
       coalesce(sum(cost_cents)   filter (where status = 'paid'), 0) as cost_cents,
       coalesce(sum(margin_cents) filter (where status = 'paid'), 0) as margin_cents
  from public.screening_charges
 group by 1, 2, 3;

-- Owners place and pay for screenings only through the functions below.
drop policy screening_requests_insert on public.screening_requests;
drop policy screening_requests_update on public.screening_requests;
drop policy screening_requests_delete on public.screening_requests;
revoke insert, update, delete on public.screening_requests from authenticated;

-- ---------------------------------------------------------------------------
-- Public (applicant) functions
-- ---------------------------------------------------------------------------
create or replace function public.application_link_info(p_token text)
returns table (property_name text, unit_label text, city text, state text, rent_cents bigint,
               bedrooms numeric, bathrooms numeric, owner_name text, title text, is_open boolean)
language sql stable security definer set search_path = public as $$
  select p.name, u.label, p.city, p.state, coalesce(l.rent_cents, u.market_rent_cents),
         u.bedrooms, u.bathrooms, w.name, l.title, l.is_open and u.archived_at is null and p.archived_at is null
    from public.application_links l
    join public.properties p on p.id = l.property_id
    join public.workspaces w on w.id = l.workspace_id
    left join public.units u on u.id = l.unit_id
   where l.token = p_token and length(p_token) = 64
$$;

create or replace function public.submit_rental_application(p_token text, p_app jsonb, p_consent jsonb)
returns table (application_id uuid, access_key text)
language plpgsql volatile security definer set search_path = public as $$
declare
  v_link public.application_links%rowtype;
  v_id uuid;
  v_key text;
begin
  select * into v_link from public.application_links where token = p_token and length(p_token) = 64;
  if not found or not v_link.is_open then
    raise exception 'This application link is closed or invalid' using errcode = 'P0002';
  end if;
  -- Basic abuse limits per link.
  if (select count(*) from public.rental_applications where link_id = v_link.id and submitted_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many applications on this link right now. Try again later.' using errcode = '54000';
  end if;
  if coalesce((p_consent ->> 'agreed')::boolean, false) is not true then
    raise exception 'Consent to a screening report is required' using errcode = '23514';
  end if;

  insert into public.rental_applications (
    workspace_id, link_id, property_id, unit_id, first_name, last_name, email, phone, date_of_birth, ssn_last4,
    desired_move_in, monthly_income_cents, current_address, details,
    consent_name, consent_version, consent_ip, consent_user_agent)
  values (
    v_link.workspace_id, v_link.id, v_link.property_id, v_link.unit_id,
    trim(p_app ->> 'first_name'), trim(p_app ->> 'last_name'), lower(trim(p_app ->> 'email')),
    nullif(trim(p_app ->> 'phone'), ''), nullif(p_app ->> 'date_of_birth', '')::date,
    nullif(p_app ->> 'ssn_last4', ''), nullif(p_app ->> 'desired_move_in', '')::date,
    nullif(p_app ->> 'monthly_income_cents', '')::bigint, nullif(trim(p_app ->> 'current_address'), ''),
    coalesce(p_app -> 'details', '{}'::jsonb),
    trim(p_consent ->> 'name'), coalesce(p_consent ->> 'version', 'unknown'),
    left(p_consent ->> 'ip', 64), left(p_consent ->> 'user_agent', 400))
  returning id, rental_applications.access_key into v_id, v_key;

  perform private.notify_owners(v_link.workspace_id, 'application_new',
    'New rental application: ' || trim(p_app ->> 'first_name') || ' ' || trim(p_app ->> 'last_name'),
    'Submitted through your application link.', '/app/applications/' || v_id);

  return query select v_id, v_key;
end $$;

create or replace function public.application_status(p_id uuid, p_key text)
returns table (first_name text, status text, info_request text, property_name text, unit_label text,
               workspace_id uuid, document_count integer, can_upload boolean)
language sql stable security definer set search_path = public as $$
  select a.first_name, a.status, a.info_request, p.name, u.label, a.workspace_id,
         (select count(*)::integer from public.application_documents d where d.application_id = a.id),
         a.status in ('submitted', 'info_requested') and a.submitted_at > now() - interval '60 days'
    from public.rental_applications a
    join public.properties p on p.id = a.property_id
    left join public.units u on u.id = a.unit_id
   where a.id = p_id and a.access_key = p_key and length(p_key) = 64
$$;

-- Storage check: <workspace_id>/<application_id>/<access_key>/<file>. Public (anon uploads need it);
-- it reveals nothing without the 64-character access key.
create or replace function public.application_upload_ok(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.rental_applications a
     where a.workspace_id::text = split_part(p_name, '/', 1)
       and a.id::text = split_part(p_name, '/', 2)
       and a.access_key = split_part(p_name, '/', 3)
       and a.status in ('submitted', 'info_requested')
       and a.submitted_at > now() - interval '60 days'
       and (select count(*) from public.application_documents d where d.application_id = a.id) < 20)
$$;

create or replace function public.register_application_document(p_id uuid, p_key text, p_name text, p_path text, p_size bigint)
returns void
language plpgsql volatile security definer set search_path = public as $$
declare a public.rental_applications%rowtype;
begin
  select * into a from public.rental_applications where id = p_id and access_key = p_key and length(p_key) = 64;
  if not found or not public.application_upload_ok(p_path) or split_part(p_path, '/', 2) <> p_id::text then
    raise exception 'Uploads are closed for this application' using errcode = 'insufficient_privilege';
  end if;
  insert into public.application_documents (workspace_id, application_id, name, storage_path, size_bytes)
  values (a.workspace_id, a.id, left(coalesce(nullif(trim(p_name), ''), 'Document'), 200), p_path, p_size);
  if a.status = 'info_requested' then
    perform private.notify_owners(a.workspace_id, 'application_docs',
      a.first_name || ' ' || a.last_name || ' added a document', p_name, '/app/applications/' || a.id);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Owner functions: screening orders
-- ---------------------------------------------------------------------------
create or replace function public.order_screening(p_application_id uuid, p_product text, p_provider text)
returns table (screening_id uuid, price_cents integer, product_name text)
language plpgsql volatile security definer set search_path = public as $$
declare
  a public.rental_applications%rowtype;
  pr public.screening_products%rowtype;
  v_id uuid;
begin
  select * into a from public.rental_applications where id = p_application_id;
  if not found or not private.is_workspace_writer(a.workspace_id) then
    raise exception 'Application not found' using errcode = 'insufficient_privilege';
  end if;
  if a.status not in ('submitted', 'info_requested') then
    raise exception 'Screening can only be ordered before a decision' using errcode = '23514';
  end if;
  select * into pr from public.screening_products where key = p_product and active;
  if not found then raise exception 'Choose a screening package' using errcode = '23514'; end if;
  if p_provider not in ('sandbox', 'transunion') then raise exception 'Unknown provider'; end if;
  if exists (select 1 from public.screening_requests r where r.application_id = a.id
               and r.charge_status in ('paid', 'sandbox') and r.status <> 'canceled') then
    raise exception 'A screening is already in progress or complete for this applicant' using errcode = '23505';
  end if;
  -- An unpaid order (e.g. checkout was closed) is reused, with the package the owner picked now.
  select r.id into v_id from public.screening_requests r
   where r.application_id = a.id and r.charge_status in ('unpaid', 'pending', 'failed') and r.status <> 'canceled'
   order by r.requested_at desc limit 1;
  if v_id is not null then
    update public.screening_requests set product_key = pr.key, price_cents = pr.price_cents, provider = p_provider,
           charge_status = 'unpaid', stripe_checkout_id = null where id = v_id;
    return query select v_id, pr.price_cents, pr.name;
    return;
  end if;

  insert into public.screening_requests (workspace_id, application_id, property_id, applicant_name, applicant_email,
                                         provider, product_key, price_cents, charge_status, status)
  values (a.workspace_id, a.id, a.property_id, a.first_name || ' ' || a.last_name, a.email,
          p_provider, pr.key, pr.price_cents, 'unpaid', 'requested')
  returning id into v_id;
  return query select v_id, pr.price_cents, pr.name;
end $$;

-- Owners reuse an unpaid order (e.g. they closed checkout) instead of stacking new ones.
create or replace function public.mark_screening_checkout(p_screening_id uuid, p_checkout_id text)
returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  update public.screening_requests set stripe_checkout_id = p_checkout_id, charge_status = 'pending'
   where id = p_screening_id and charge_status in ('unpaid', 'pending') and private.is_workspace_writer(workspace_id);
  if not found then raise exception 'Screening not found' using errcode = 'insufficient_privilege'; end if;
end $$;

create or replace function public.cancel_unpaid_screening(p_screening_id uuid)
returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  update public.screening_requests set status = 'canceled'
   where id = p_screening_id and charge_status in ('unpaid', 'pending', 'failed') and private.is_workspace_writer(workspace_id);
  if not found then raise exception 'Only unpaid screenings can be canceled' using errcode = 'insufficient_privilege'; end if;
end $$;

-- Records Motion PMG's revenue, cost and margin for a screening.
create or replace function private.record_screening_charge(r public.screening_requests, p_mode text) returns void
language sql volatile security definer set search_path = public as $$
  insert into public.screening_charges (screening_request_id, workspace_id, product_key, price_cents, cost_cents, mode, stripe_payment_intent)
  select r.id, r.workspace_id, r.product_key, r.price_cents, p.cost_cents, p_mode, r.stripe_payment_intent
    from public.screening_products p where p.key = r.product_key
  on conflict (screening_request_id) do nothing
$$;

-- Sandbox: no card is charged and the report is sample data. Only while the workspace's billing is in sandbox mode.
create or replace function public.sandbox_complete_screening(p_screening_id uuid, p_credit_score integer,
                                                             p_recommendation text, p_summary text)
returns void
language plpgsql volatile security definer set search_path = public as $$
declare r public.screening_requests%rowtype;
begin
  select * into r from public.screening_requests where id = p_screening_id;
  if not found or not private.is_workspace_writer(r.workspace_id) then
    raise exception 'Screening not found' using errcode = 'insufficient_privilege';
  end if;
  if r.provider <> 'sandbox' or r.charge_status not in ('unpaid', 'pending') then
    raise exception 'Not a sandbox screening' using errcode = 'insufficient_privilege';
  end if;
  if (select billing_mode from public.workspaces where id = r.workspace_id) <> 'sandbox' then
    raise exception 'Billing is live; pay for the screening through checkout' using errcode = 'insufficient_privilege';
  end if;
  update public.screening_requests
     set charge_status = 'sandbox', paid_at = now(), status = 'completed', completed_at = now(),
         credit_score = p_credit_score, recommendation = p_recommendation,
         summary = 'SAMPLE DATA (sandbox, not a real report). ' || left(coalesce(p_summary, ''), 1000)
   where id = r.id
  returning * into r;
  perform private.record_screening_charge(r, 'sandbox');
end $$;

-- Stripe webhook (service role): the owner paid.
create or replace function public.settle_screening_payment(p_screening_id uuid, p_payment_intent text, p_live boolean)
returns public.screening_requests
language plpgsql volatile security definer set search_path = public as $$
declare r public.screening_requests%rowtype;
begin
  update public.screening_requests
     set charge_status = 'paid', paid_at = coalesce(paid_at, now()), stripe_payment_intent = p_payment_intent,
         status = case when status = 'requested' then 'in_progress' else status end
   where id = p_screening_id and charge_status in ('unpaid', 'pending', 'paid')
  returning * into r;
  if not found then raise exception 'Screening % not payable', p_screening_id; end if;
  perform private.record_screening_charge(r, case when p_live then 'live' else 'test' end);
  return r;
end $$;

-- Provider callback / polling (service role): order placed or report ready.
create or replace function public.update_screening_result(p_screening_id uuid, p_provider_ref text, p_provider_status text,
                                                          p_status text, p_credit_score integer, p_recommendation text,
                                                          p_summary text, p_invited boolean)
returns void
language sql volatile security definer set search_path = public as $$
  update public.screening_requests
     set provider_ref = coalesce(p_provider_ref, provider_ref),
         provider_status = coalesce(p_provider_status, provider_status),
         status = coalesce(p_status, status),
         credit_score = coalesce(p_credit_score, credit_score),
         recommendation = coalesce(p_recommendation, recommendation),
         summary = coalesce(p_summary, summary),
         applicant_invited_at = case when p_invited then coalesce(applicant_invited_at, now()) else applicant_invited_at end,
         completed_at = case when p_status = 'completed' then coalesce(completed_at, now()) else completed_at end
   where id = p_screening_id
$$;

-- Applying a decision that relied on a screening report marks it for an adverse action notice.
create or replace function private.application_used_report() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('approved', 'denied') and old.status not in ('approved', 'denied') then
    new.decided_at := now();
    new.decided_by := auth.uid();
    new.used_consumer_report := exists (select 1 from public.screening_requests r
                                         where r.application_id = new.id and r.status = 'completed');
  end if;
  if new.status = 'info_requested' and old.status is distinct from 'info_requested' then
    new.info_requested_at := now();
  end if;
  return new;
end $$;
create trigger rental_applications_decision before update of status on public.rental_applications
  for each row execute function private.application_used_report();

-- ---------------------------------------------------------------------------
-- Row level security and grants
-- ---------------------------------------------------------------------------
alter table public.application_links enable row level security;
create policy application_links_select on public.application_links for select to authenticated using (private.is_workspace_member(workspace_id));
create policy application_links_insert on public.application_links for insert to authenticated with check (private.is_workspace_writer(workspace_id));
create policy application_links_update on public.application_links for update to authenticated
  using (private.is_workspace_writer(workspace_id)) with check (private.is_workspace_writer(workspace_id));
create policy application_links_delete on public.application_links for delete to authenticated using (private.is_workspace_writer(workspace_id));
grant select, insert, update, delete on public.application_links to authenticated, service_role;

alter table public.rental_applications enable row level security;
create policy rental_applications_select on public.rental_applications for select to authenticated using (private.is_workspace_member(workspace_id));
create policy rental_applications_update on public.rental_applications for update to authenticated
  using (private.is_workspace_writer(workspace_id)) with check (private.is_workspace_writer(workspace_id));
create policy rental_applications_delete on public.rental_applications for delete to authenticated using (private.is_workspace_writer(workspace_id));
-- Owners cannot add applications or change what the applicant submitted.
grant select, delete on public.rental_applications to authenticated;
grant update (status, info_request, decision_note, denial_reasons, conditions, score_key_factors, adverse_notice_sent_at, tenant_id, lease_id)
  on public.rental_applications to authenticated;
grant select, insert, update, delete on public.rental_applications to service_role;

alter table public.application_documents enable row level security;
create policy application_documents_select on public.application_documents for select to authenticated using (private.is_workspace_member(workspace_id));
create policy application_documents_delete on public.application_documents for delete to authenticated using (private.is_workspace_writer(workspace_id));
grant select, delete on public.application_documents to authenticated;
grant select, insert, update, delete on public.application_documents to service_role;

alter table public.screening_products enable row level security;
create policy screening_products_read on public.screening_products for select to authenticated using (true);
grant select (key, name, description, price_cents, active, sort_order) on public.screening_products to authenticated;
grant select, insert, update, delete on public.screening_products to service_role;

alter table public.screening_charges enable row level security;
revoke all on public.screening_charges from anon, authenticated;
revoke all on public.screening_margin_report from anon, authenticated;
grant select, insert, update on public.screening_charges to service_role;
grant select on public.screening_margin_report to service_role;

-- Functions: applicants (anon) get only the three applicant functions.
revoke execute on function public.application_link_info(text), public.submit_rental_application(text, jsonb, jsonb),
  public.application_status(uuid, text), public.register_application_document(uuid, text, text, text, bigint),
  public.order_screening(uuid, text, text), public.mark_screening_checkout(uuid, text), public.cancel_unpaid_screening(uuid),
  public.sandbox_complete_screening(uuid, integer, text, text), public.settle_screening_payment(uuid, text, boolean),
  public.update_screening_result(uuid, text, text, text, integer, text, text, boolean) from public, anon, authenticated;
grant execute on function public.application_link_info(text), public.submit_rental_application(text, jsonb, jsonb),
  public.application_status(uuid, text), public.register_application_document(uuid, text, text, text, bigint)
  to anon, authenticated, service_role;
grant execute on function public.order_screening(uuid, text, text), public.mark_screening_checkout(uuid, text),
  public.cancel_unpaid_screening(uuid), public.sandbox_complete_screening(uuid, integer, text, text)
  to authenticated, service_role;
grant execute on function public.settle_screening_payment(uuid, text, boolean),
  public.update_screening_result(uuid, text, text, text, integer, text, text, boolean) to service_role;
revoke execute on function private.random_token(),
  private.record_screening_charge(public.screening_requests, text), private.application_used_report() from public, anon;
grant execute on function private.random_token() to authenticated, service_role;
grant execute on function public.application_upload_ok(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Storage: private "applications" bucket. Applicants upload with their key;
-- only workspace members can read.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('applications', 'applications', false, 10485760,
            array['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/webp'])
    on conflict (id) do nothing;
    execute $p$create policy applications_upload on storage.objects for insert to anon, authenticated
      with check (bucket_id = 'applications' and public.application_upload_ok(name))$p$;
    execute $p$create policy applications_read on storage.objects for select to authenticated
      using (bucket_id = 'applications' and private.is_workspace_member(((storage.foldername(name))[1])::uuid))$p$;
    execute $p$create policy applications_remove on storage.objects for delete to authenticated
      using (bucket_id = 'applications' and private.is_workspace_writer(((storage.foldername(name))[1])::uuid))$p$;
  end if;
end $$;
