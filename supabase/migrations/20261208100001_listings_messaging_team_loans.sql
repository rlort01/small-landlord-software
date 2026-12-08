-- TurboTenant parity, part 1:
--   * Rental listings with photos, a public page, lead inquiries with the
--     owner's pre-screen questions, and showing time slots renters can book.
--   * Two-way messages between owners and tenants.
--   * Team members: invite by email with a role.
--   * Mortgage / loan tracking with recorded payments.
--
-- Public visitors (not signed in) only reach listings through the security
-- definer functions listing_public and submit_listing_inquiry.

-- ---------------------------------------------------------------------------
-- Listings
-- ---------------------------------------------------------------------------
-- 12 hex characters: short enough to share, and listings are public anyway.
create or replace function private.random_slug() returns text
language sql volatile as $$
  select substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
$$;
revoke execute on function private.random_slug() from public, anon;
grant execute on function private.random_slug() to authenticated, service_role;

create table public.listings (
  id                  uuid primary key default gen_random_uuid(),
  workspace_id        uuid not null references public.workspaces (id) on delete cascade,
  property_id         uuid not null,
  unit_id             uuid not null,
  slug                text not null unique default private.random_slug(),
  status              text not null default 'draft' check (status in ('draft', 'published', 'closed')),
  title               text not null check (length(trim(title)) between 1 and 120),
  description         text check (length(description) <= 6000),
  rent_cents          bigint not null check (rent_cents > 0),
  deposit_cents       bigint check (deposit_cents >= 0),
  available_on        date,
  lease_terms         text check (length(lease_terms) <= 200),
  pets_policy         text check (length(pets_policy) <= 200),
  amenities           text[] not null default '{}' check (cardinality(amenities) <= 40),
  show_street_address boolean not null default true,
  -- Up to 10 short questions every inquiry must answer.
  prescreen_questions jsonb not null default '[]'::jsonb
                        check (jsonb_typeof(prescreen_questions) = 'array' and jsonb_array_length(prescreen_questions) <= 10),
  application_link_id uuid,
  published_at        timestamptz,
  closed_at           timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (property_id, workspace_id) references public.properties (id, workspace_id) on delete cascade,
  foreign key (unit_id, workspace_id) references public.units (id, workspace_id) on delete cascade,
  foreign key (application_link_id, workspace_id) references public.application_links (id, workspace_id) on delete set null (application_link_id)
);
create index listings_workspace_idx on public.listings (workspace_id, created_at desc);

create or replace function private.listing_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  if new.status = 'published' and old.status is distinct from 'published' then new.published_at := now(); end if;
  if new.status = 'closed' and old.status is distinct from 'closed' then new.closed_at := now(); end if;
  return new;
end $$;
create trigger listings_touch before update on public.listings for each row execute function private.listing_touch();

create table public.listing_photos (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  listing_id    uuid not null,
  storage_path  text not null unique,
  sort_order    smallint not null default 0,
  created_at    timestamptz not null default now(),
  check (storage_path like workspace_id::text || '/' || listing_id::text || '/%'),
  foreign key (listing_id, workspace_id) references public.listings (id, workspace_id) on delete cascade
);
create index listing_photos_listing_idx on public.listing_photos (listing_id, sort_order);

create table public.showing_slots (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null,
  listing_id       uuid not null,
  starts_at        timestamptz not null,
  duration_minutes smallint not null default 30 check (duration_minutes between 10 and 240),
  capacity         smallint not null default 1 check (capacity between 1 and 20),
  canceled_at      timestamptz,
  created_at       timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (listing_id, workspace_id) references public.listings (id, workspace_id) on delete cascade
);
create index showing_slots_listing_idx on public.showing_slots (listing_id, starts_at);

create table public.listing_leads (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null,
  listing_id      uuid not null,
  name            text not null check (length(trim(name)) between 1 and 120),
  email           text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 200),
  phone           text check (length(phone) <= 30),
  message         text check (length(message) <= 2000),
  -- [{"q": "...", "a": "..."}] for the listing's pre-screen questions.
  answers         jsonb not null default '[]'::jsonb check (jsonb_typeof(answers) = 'array' and pg_column_size(answers) < 16384),
  desired_move_in date,
  status          text not null default 'new'
                    check (status in ('new', 'contacted', 'showing', 'applied', 'not_a_fit', 'closed')),
  showing_slot_id uuid,
  showing_status  text not null default 'none' check (showing_status in ('none', 'booked', 'canceled', 'attended', 'no_show')),
  owner_notes     text check (length(owner_notes) <= 2000),
  created_at      timestamptz not null default now(),
  foreign key (listing_id, workspace_id) references public.listings (id, workspace_id) on delete cascade,
  foreign key (showing_slot_id, workspace_id) references public.showing_slots (id, workspace_id) on delete set null (showing_slot_id)
);
create index listing_leads_workspace_idx on public.listing_leads (workspace_id, created_at desc);
create index listing_leads_listing_idx on public.listing_leads (listing_id, created_at);
create index listing_leads_slot_idx on public.listing_leads (showing_slot_id);

-- Public: everything a renter needs to see on the listing page.
create or replace function public.listing_public(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', l.id,
    'title', l.title,
    'description', l.description,
    'rent_cents', l.rent_cents,
    'deposit_cents', l.deposit_cents,
    'available_on', l.available_on,
    'lease_terms', l.lease_terms,
    'pets_policy', l.pets_policy,
    'amenities', to_jsonb(l.amenities),
    'questions', l.prescreen_questions,
    'workspace_id', l.workspace_id,
    'owner_name', w.name,
    'property_name', p.name,
    'street', case when l.show_street_address then concat_ws(', ', p.address_line1, nullif(p.address_line2, '')) end,
    'city', p.city, 'state', p.state, 'postal_code', p.postal_code,
    'unit_label', u.label, 'bedrooms', u.bedrooms, 'bathrooms', u.bathrooms, 'square_feet', u.square_feet,
    'apply_token', (select a.token from public.application_links a where a.id = l.application_link_id and a.is_open),
    'photos', coalesce((select jsonb_agg(ph.storage_path order by ph.sort_order, ph.created_at)
                          from public.listing_photos ph where ph.listing_id = l.id), '[]'::jsonb),
    'slots', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'starts_at', s.starts_at, 'minutes', s.duration_minutes)
                                        order by s.starts_at)
                         from public.showing_slots s
                        where s.listing_id = l.id and s.canceled_at is null and s.starts_at > now() + interval '1 hour'
                          and s.starts_at < now() + interval '60 days'
                          and (select count(*) from public.listing_leads x
                                where x.showing_slot_id = s.id and x.showing_status = 'booked') < s.capacity), '[]'::jsonb))
    from public.listings l
    join public.properties p on p.id = l.property_id
    join public.units u on u.id = l.unit_id
    join public.workspaces w on w.id = l.workspace_id
   where l.slug = p_slug and l.status = 'published' and p.archived_at is null and u.archived_at is null
$$;

-- Public: a renter asks about a listing and optionally books a showing slot.
create or replace function public.submit_listing_inquiry(p_slug text, p_lead jsonb)
returns table (lead_id uuid, showing_starts_at timestamptz)
language plpgsql volatile security definer set search_path = public as $$
declare
  l public.listings%rowtype;
  v_slot public.showing_slots%rowtype;
  v_id uuid;
  v_name text := trim(coalesce(p_lead ->> 'name', ''));
begin
  select * into l from public.listings where slug = p_slug and status = 'published';
  if not found then
    raise exception 'This listing is no longer available' using errcode = 'P0002';
  end if;
  if (select count(*) from public.listing_leads where listing_id = l.id and created_at > now() - interval '1 hour') >= 40 then
    raise exception 'Too many inquiries on this listing right now. Try again later.' using errcode = '54000';
  end if;
  if nullif(p_lead ->> 'slot_id', '') is not null then
    select * into v_slot from public.showing_slots
     where id = (p_lead ->> 'slot_id')::uuid and listing_id = l.id and canceled_at is null and starts_at > now()
     for update;
    if not found or (select count(*) from public.listing_leads x where x.showing_slot_id = v_slot.id and x.showing_status = 'booked') >= v_slot.capacity then
      raise exception 'That showing time was just taken. Pick another.' using errcode = '23505';
    end if;
  end if;

  insert into public.listing_leads (workspace_id, listing_id, name, email, phone, message, answers, desired_move_in,
                                    status, showing_slot_id, showing_status)
  values (l.workspace_id, l.id, v_name, lower(trim(p_lead ->> 'email')), nullif(trim(p_lead ->> 'phone'), ''),
          nullif(trim(p_lead ->> 'message'), ''), coalesce(p_lead -> 'answers', '[]'::jsonb),
          nullif(p_lead ->> 'desired_move_in', '')::date,
          case when v_slot.id is null then 'new' else 'showing' end,
          v_slot.id, case when v_slot.id is null then 'none' else 'booked' end)
  returning id into v_id;

  perform private.notify_owners(l.workspace_id, 'lead_new',
    case when v_slot.id is null then 'New inquiry: ' else 'Showing booked: ' end || v_name || ' (' || l.title || ')',
    case when v_slot.id is null then left(coalesce(p_lead ->> 'message', ''), 200)
         else 'Showing at ' || to_char(v_slot.starts_at at time zone 'America/New_York', 'Mon DD, HH12:MI AM') || ' Eastern' end,
    '/app/listings/' || l.id);
  return query select v_id, v_slot.starts_at;
end $$;

-- ---------------------------------------------------------------------------
-- Messages between owners and tenants
-- ---------------------------------------------------------------------------
create table public.messages (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null,
  tenant_id      uuid not null,
  sender         text not null check (sender in ('owner', 'tenant')),
  sender_user_id uuid not null default auth.uid() references auth.users (id) on delete set null,
  body           text not null check (length(trim(body)) between 1 and 5000),
  read_at        timestamptz,
  created_at     timestamptz not null default now(),
  foreign key (tenant_id, workspace_id) references public.tenants (id, workspace_id) on delete cascade
);
create index messages_tenant_idx on public.messages (tenant_id, created_at);
create index messages_unread_idx on public.messages (workspace_id) where read_at is null;

create or replace function private.notify_on_message() returns trigger
language plpgsql security definer set search_path = public as $$
declare t public.tenants%rowtype;
begin
  select * into t from public.tenants where id = new.tenant_id;
  if new.sender = 'tenant' then
    perform private.notify_owners(new.workspace_id, 'message', 'Message from ' || t.first_name || ' ' || t.last_name,
      left(new.body, 200), '/app/tenants/' || t.id || '#messages');
  elsif t.user_id is not null then
    perform private.notify(new.workspace_id, t.user_id, 'message',
      'New message from ' || (select name from public.workspaces where id = new.workspace_id),
      left(new.body, 200), '/portal/messages', null);
  end if;
  return null;
end $$;
create trigger messages_notify after insert on public.messages for each row execute function private.notify_on_message();

-- Marks the other side's messages in a conversation as read.
create or replace function public.mark_messages_read(p_tenant_id uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
declare v_ws uuid;
begin
  select workspace_id into v_ws from public.tenants where id = p_tenant_id;
  if p_tenant_id in (select private.my_tenant_ids()) then
    update public.messages set read_at = now() where tenant_id = p_tenant_id and sender = 'owner' and read_at is null;
  elsif private.is_workspace_member(v_ws) then
    update public.messages set read_at = now() where tenant_id = p_tenant_id and sender = 'tenant' and read_at is null;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Team invites
-- ---------------------------------------------------------------------------
create table public.workspace_invites (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email        text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 200),
  role         text not null check (role in ('admin', 'bookkeeper', 'viewer')),
  token        text not null unique default private.random_token(),
  invited_by   uuid default auth.uid() references auth.users (id) on delete set null,
  expires_at   timestamptz not null default now() + interval '14 days',
  accepted_at  timestamptz,
  accepted_by  uuid references auth.users (id) on delete set null,
  revoked_at   timestamptz,
  created_at   timestamptz not null default now()
);
create index workspace_invites_workspace_idx on public.workspace_invites (workspace_id, created_at desc);

-- What an invitee sees before accepting.
create or replace function public.workspace_invite_info(p_token text)
returns table (workspace_name text, role text, email text, usable boolean)
language sql stable security definer set search_path = public as $$
  select w.name, i.role, i.email, i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
    from public.workspace_invites i join public.workspaces w on w.id = i.workspace_id
   where i.token = p_token and length(p_token) = 64
$$;

create or replace function public.accept_workspace_invite(p_token text) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare
  i public.workspace_invites%rowtype;
  v_email text;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = 'insufficient_privilege'; end if;
  select * into i from public.workspace_invites where token = p_token and length(p_token) = 64 for update;
  if not found or i.revoked_at is not null or i.expires_at < now() or i.accepted_at is not null then
    raise exception 'This invite is no longer valid' using errcode = 'P0002';
  end if;
  select lower(email) into v_email from auth.users where id = auth.uid();
  if v_email is distinct from lower(i.email) then
    raise exception 'This invite was sent to a different email address' using errcode = 'insufficient_privilege';
  end if;
  -- The app shows one workspace per login, so a login that already belongs to another
  -- workspace can't join a second one (it would mix the two portfolios).
  if exists (select 1 from public.workspace_members m where m.user_id = auth.uid() and m.workspace_id <> i.workspace_id) then
    raise exception 'This login already has its own SkipPM workspace. Accept the invite with a different email.' using errcode = '23505';
  end if;
  insert into public.workspace_members (workspace_id, user_id, role) values (i.workspace_id, auth.uid(), i.role)
  on conflict (workspace_id, user_id) do nothing;
  update public.workspace_invites set accepted_at = now(), accepted_by = auth.uid() where id = i.id;
  return i.workspace_id;
end $$;

-- Members with their email, for the team page.
create or replace function public.workspace_member_list(p_workspace_id uuid)
returns table (user_id uuid, email text, role text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.user_id, u.email::text, m.role, m.created_at
    from public.workspace_members m join auth.users u on u.id = m.user_id
   where m.workspace_id = p_workspace_id and private.is_workspace_member(p_workspace_id)
   order by m.created_at
$$;

-- A workspace always keeps at least one owner.
create or replace function private.keep_an_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner')
     and exists (select 1 from public.workspaces where id = old.workspace_id)
     and not exists (select 1 from public.workspace_members m
                      where m.workspace_id = old.workspace_id and m.role = 'owner' and m.user_id <> old.user_id) then
    raise exception 'A workspace needs at least one owner' using errcode = '23514';
  end if;
  return coalesce(new, old);
end $$;
create trigger workspace_members_keep_owner before update or delete on public.workspace_members
  for each row execute function private.keep_an_owner();

-- ---------------------------------------------------------------------------
-- Loans
-- ---------------------------------------------------------------------------
create table public.property_loans (
  id                       uuid primary key default gen_random_uuid(),
  workspace_id             uuid not null,
  property_id              uuid not null,
  lender                   text not null check (length(trim(lender)) between 1 and 120),
  loan_number_last4        text check (loan_number_last4 ~ '^[0-9A-Za-z]{1,4}$'),
  original_principal_cents bigint not null check (original_principal_cents > 0),
  -- Annual rate in percent, e.g. 6.125.
  annual_rate              numeric(6, 4) not null check (annual_rate >= 0 and annual_rate < 50),
  term_months              smallint not null check (term_months between 1 and 600),
  first_payment_date       date not null,
  -- Principal + interest. Computed from the terms when left empty.
  payment_cents            bigint check (payment_cents > 0),
  escrow_cents             bigint not null default 0 check (escrow_cents >= 0),
  notes                    text check (length(notes) <= 2000),
  archived_at              timestamptz,
  created_at               timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (property_id, workspace_id) references public.properties (id, workspace_id) on delete cascade
);
create index property_loans_property_idx on public.property_loans (property_id);

create table public.loan_payments (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null,
  loan_id          uuid not null,
  payment_number   integer not null check (payment_number > 0),
  paid_on          date not null,
  principal_cents  bigint not null check (principal_cents >= 0),
  interest_cents   bigint not null check (interest_cents >= 0),
  escrow_cents     bigint not null default 0 check (escrow_cents >= 0),
  journal_entry_id uuid references public.journal_entries (id),
  created_at       timestamptz not null default now(),
  unique (loan_id, payment_number),
  foreign key (loan_id, workspace_id) references public.property_loans (id, workspace_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Row level security and grants
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['listings', 'listing_photos', 'showing_slots', 'listing_leads', 'property_loans', 'loan_payments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.is_workspace_member(workspace_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (private.is_workspace_writer(workspace_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (private.is_workspace_writer(workspace_id)) with check (private.is_workspace_writer(workspace_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (private.is_workspace_writer(workspace_id))', t || '_delete', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t);
  end loop;
end $$;
-- Loan payments are a record of what was posted: only the link to the journal entry can be set afterwards.
revoke update on public.loan_payments from authenticated;
grant update (journal_entry_id) on public.loan_payments to authenticated;

alter table public.messages enable row level security;
create policy messages_select on public.messages for select to authenticated
  using (private.is_workspace_member(workspace_id) or tenant_id in (select private.my_tenant_ids()));
create policy messages_insert on public.messages for insert to authenticated
  with check (sender_user_id = auth.uid() and (
    (sender = 'owner' and private.is_workspace_writer(workspace_id))
    or (sender = 'tenant' and tenant_id in (select private.my_tenant_ids()))));
grant select on public.messages to authenticated;
grant insert (workspace_id, tenant_id, sender, body) on public.messages to authenticated;
grant select, insert, update, delete on public.messages to service_role;

alter table public.workspace_invites enable row level security;
create policy workspace_invites_select on public.workspace_invites for select to authenticated using (private.is_workspace_owner(workspace_id));
create policy workspace_invites_insert on public.workspace_invites for insert to authenticated with check (private.is_workspace_owner(workspace_id));
create policy workspace_invites_update on public.workspace_invites for update to authenticated
  using (private.is_workspace_owner(workspace_id)) with check (private.is_workspace_owner(workspace_id));
grant select, insert (workspace_id, email, role) on public.workspace_invites to authenticated;
grant update (revoked_at) on public.workspace_invites to authenticated;
grant select, insert, update, delete on public.workspace_invites to service_role;

revoke execute on function public.listing_public(text), public.submit_listing_inquiry(text, jsonb),
  public.mark_messages_read(uuid), public.workspace_invite_info(text), public.accept_workspace_invite(text),
  public.workspace_member_list(uuid) from public, anon, authenticated;
grant execute on function public.listing_public(text), public.submit_listing_inquiry(text, jsonb) to anon, authenticated, service_role;
grant execute on function public.mark_messages_read(uuid), public.workspace_invite_info(text),
  public.accept_workspace_invite(text), public.workspace_member_list(uuid) to authenticated, service_role;
revoke execute on function private.listing_touch(), private.notify_on_message(), private.keep_an_owner() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Storage: public "listing-photos" bucket. Anyone can view; only workspace
-- writers can add or remove, under <workspace_id>/<listing_id>/.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('listing-photos', 'listing-photos', true, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do nothing;
    execute $p$create policy listing_photos_upload on storage.objects for insert to authenticated
      with check (bucket_id = 'listing-photos' and private.is_workspace_writer(((storage.foldername(name))[1])::uuid))$p$;
    execute $p$create policy listing_photos_remove on storage.objects for delete to authenticated
      using (bucket_id = 'listing-photos' and private.is_workspace_writer(((storage.foldername(name))[1])::uuid))$p$;
  end if;
end $$;
