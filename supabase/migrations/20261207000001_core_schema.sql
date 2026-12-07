-- Core portfolio schema for self-managing owners (1 to 50 doors).
--
-- Hierarchy: workspace (the paying subscriber) -> entities (individual, LLC,
-- partnership; each keeps its own books) -> properties -> units -> leases.
-- Money is always stored as integer cents.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Workspaces and membership
-- ---------------------------------------------------------------------------

create table public.workspaces (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (length(trim(name)) > 0),
  -- Subscription plan by door band: starter (<=10), growth (<=25), portfolio (<=50).
  plan         text not null default 'starter' check (plan in ('starter', 'growth', 'portfolio')),
  created_at   timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  role         text not null default 'owner' check (role in ('owner', 'admin', 'bookkeeper', 'viewer')),
  created_at   timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create index workspace_members_user_idx on public.workspace_members (user_id);

-- ---------------------------------------------------------------------------
-- Entities (who holds title and files taxes) and their partners
-- ---------------------------------------------------------------------------

create table public.entities (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  name          text not null check (length(trim(name)) > 0),
  entity_type   text not null default 'individual'
                check (entity_type in ('individual', 'llc', 'partnership', 'corporation', 'trust')),
  -- Books lock: no journal entries may be posted on or before this date.
  books_closed_through date,
  created_at    timestamptz not null default now(),
  unique (id, workspace_id)
);

create index entities_workspace_idx on public.entities (workspace_id);

-- Partners / co-owners for owner statements. Percentages must sum to <= 100.
create table public.entity_partners (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null,
  entity_id      uuid not null,
  name           text not null,
  email          text,
  ownership_pct  numeric(6, 3) not null check (ownership_pct > 0 and ownership_pct <= 100),
  created_at     timestamptz not null default now(),
  foreign key (entity_id, workspace_id) references public.entities (id, workspace_id) on delete cascade
);

create or replace function public.check_partner_pct() returns trigger
language plpgsql as $$
begin
  if (select coalesce(sum(ownership_pct), 0) from public.entity_partners where entity_id = new.entity_id) > 100 then
    raise exception 'Partner ownership for entity % exceeds 100%%', new.entity_id;
  end if;
  return new;
end $$;

create constraint trigger entity_partners_pct_check
  after insert or update on public.entity_partners
  deferrable initially deferred
  for each row execute function public.check_partner_pct();

-- ---------------------------------------------------------------------------
-- Properties and units
-- ---------------------------------------------------------------------------

create table public.properties (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null,
  entity_id      uuid not null,
  name           text not null,
  property_type  text not null default 'single_family'
                 check (property_type in ('single_family', 'multi_family', 'condo', 'townhouse', 'mobile_home', 'other')),
  address_line1  text not null,
  address_line2  text,
  city           text not null,
  state          char(2) not null,
  postal_code    text not null,
  purchase_date  date,
  purchase_price_cents bigint check (purchase_price_cents >= 0),
  archived_at    timestamptz,
  created_at     timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (entity_id, workspace_id) references public.entities (id, workspace_id) on delete restrict
);

create index properties_workspace_idx on public.properties (workspace_id);
create index properties_entity_idx on public.properties (entity_id);

create table public.units (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null,
  property_id        uuid not null,
  label              text not null default 'Main',
  bedrooms           numeric(3, 1) check (bedrooms >= 0),
  bathrooms          numeric(3, 1) check (bathrooms >= 0),
  square_feet        integer check (square_feet > 0),
  market_rent_cents  bigint check (market_rent_cents >= 0),
  archived_at        timestamptz,
  created_at         timestamptz not null default now(),
  unique (id, workspace_id),
  unique (property_id, label),
  foreign key (property_id, workspace_id) references public.properties (id, workspace_id) on delete cascade
);

create index units_workspace_idx on public.units (workspace_id);

-- Door-count limit per plan. Archived units do not count.
create or replace function public.plan_door_limit(p_plan text) returns integer
language sql immutable as $$
  select case p_plan when 'starter' then 10 when 'growth' then 25 when 'portfolio' then 50 end
$$;

create or replace function public.enforce_door_limit() returns trigger
language plpgsql as $$
declare
  v_plan  text;
  v_count integer;
begin
  if new.archived_at is not null then
    return new;
  end if;
  select plan into v_plan from public.workspaces where id = new.workspace_id;
  select count(*) into v_count from public.units
   where workspace_id = new.workspace_id and archived_at is null and id <> new.id;
  if v_count + 1 > public.plan_door_limit(v_plan) then
    raise exception 'Door limit reached for the % plan (% doors)', v_plan, public.plan_door_limit(v_plan)
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger units_door_limit
  before insert or update of archived_at on public.units
  for each row execute function public.enforce_door_limit();

-- ---------------------------------------------------------------------------
-- People: tenants and vendors
-- ---------------------------------------------------------------------------

create table public.tenants (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  first_name    text not null,
  last_name     text not null,
  email         text,
  phone         text,
  -- Set when the tenant activates the tenant portal.
  user_id       uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (id, workspace_id)
);

create index tenants_workspace_idx on public.tenants (workspace_id);
create index tenants_user_idx on public.tenants (user_id);

create table public.vendors (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null references public.workspaces (id) on delete cascade,
  name           text not null,
  trade          text,
  email          text,
  phone          text,
  -- 1099-NEC tracking. The TIN itself is never stored here.
  is_1099_eligible boolean not null default false,
  w9_received_at date,
  created_at     timestamptz not null default now(),
  unique (id, workspace_id)
);

create index vendors_workspace_idx on public.vendors (workspace_id);

-- ---------------------------------------------------------------------------
-- Leases
-- ---------------------------------------------------------------------------

create table public.leases (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null,
  unit_id            uuid not null,
  status             text not null default 'draft' check (status in ('draft', 'active', 'ended')),
  start_date         date not null,
  end_date           date,              -- null = month-to-month
  rent_cents         bigint not null check (rent_cents > 0),
  rent_due_day       smallint not null default 1 check (rent_due_day between 1 and 28),
  deposit_cents      bigint not null default 0 check (deposit_cents >= 0),
  late_fee_grace_days smallint not null default 5 check (late_fee_grace_days between 0 and 31),
  late_fee_type      text not null default 'flat' check (late_fee_type in ('none', 'flat', 'percent')),
  -- Cents when flat; basis points (500 = 5%) when percent.
  late_fee_amount    bigint not null default 0 check (late_fee_amount >= 0),
  prorate_first_month boolean not null default true,
  ended_at           date,
  created_at         timestamptz not null default now(),
  unique (id, workspace_id),
  check (end_date is null or end_date >= start_date),
  foreign key (unit_id, workspace_id) references public.units (id, workspace_id) on delete restrict
);

create index leases_workspace_idx on public.leases (workspace_id);
create index leases_unit_idx on public.leases (unit_id);

-- At most one active lease per unit.
create unique index leases_one_active_per_unit on public.leases (unit_id) where status = 'active';

create table public.lease_tenants (
  lease_id      uuid not null,
  tenant_id     uuid not null,
  workspace_id  uuid not null,
  is_primary    boolean not null default false,
  primary key (lease_id, tenant_id),
  foreign key (lease_id, workspace_id) references public.leases (id, workspace_id) on delete cascade,
  foreign key (tenant_id, workspace_id) references public.tenants (id, workspace_id) on delete restrict
);

create index lease_tenants_tenant_idx on public.lease_tenants (tenant_id);

-- Additional recurring charges besides base rent (pet rent, parking, utilities).
create table public.lease_recurring_charges (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  lease_id      uuid not null,
  description   text not null,
  amount_cents  bigint not null check (amount_cents > 0),
  -- System key of the income account to credit (see gl_accounts.system_key).
  income_account_key text not null default 'other_income',
  start_date    date not null,
  end_date      date,
  created_at    timestamptz not null default now(),
  foreign key (lease_id, workspace_id) references public.leases (id, workspace_id) on delete cascade
);
