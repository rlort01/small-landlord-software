-- Double-entry general ledger. One set of books per entity.
--
-- Invariants enforced by the database, not the app:
--   * every journal entry has at least two lines and debits = credits
--   * a line is either a debit or a credit, positive, never both
--   * lines only touch GL accounts of the entry's own entity
--   * posted entries and lines are immutable; corrections are reversals
--   * nothing may be posted into a closed period (entities.books_closed_through)
--   * an idempotency key can only be used once per entity (safe job retries)

-- ---------------------------------------------------------------------------
-- Chart of accounts
-- ---------------------------------------------------------------------------

create table public.gl_accounts (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null,
  entity_id       uuid not null,
  code            text not null,
  name            text not null,
  account_type    text not null check (account_type in ('asset', 'liability', 'equity', 'income', 'expense')),
  -- Stable key the app posts against (e.g. 'rent_income'); null for user-created accounts.
  system_key      text,
  -- IRS Schedule E (Form 1040) line number this account rolls up to, if any.
  schedule_e_line smallint check (schedule_e_line between 3 and 19),
  is_bank_account boolean not null default false,
  archived_at     timestamptz,
  created_at      timestamptz not null default now(),
  unique (id, entity_id),
  unique (entity_id, code),
  unique (entity_id, system_key),
  foreign key (entity_id, workspace_id) references public.entities (id, workspace_id) on delete cascade
);

create index gl_accounts_workspace_idx on public.gl_accounts (workspace_id);

-- Normal balance side: assets and expenses are debit-normal; the rest credit-normal.
create or replace function public.gl_normal_sign(p_account_type text) returns integer
language sql immutable as $$
  select case when p_account_type in ('asset', 'expense') then 1 else -1 end
$$;

-- Default chart of accounts, mapped to Schedule E lines.
create or replace function public.seed_chart_of_accounts(p_entity_id uuid) returns void
language plpgsql as $$
declare
  v_workspace_id uuid;
begin
  select workspace_id into v_workspace_id from public.entities where id = p_entity_id;
  insert into public.gl_accounts (workspace_id, entity_id, code, name, account_type, system_key, schedule_e_line, is_bank_account)
  select v_workspace_id, p_entity_id, c.code, c.name, c.account_type, c.system_key, c.schedule_e_line, c.is_bank
  from (values
    ('1000', 'Operating cash',                     'asset',     'cash_operating',            null::smallint, true),
    ('1010', 'Security deposit cash',              'asset',     'cash_security_deposits',    null, true),
    ('1100', 'Accounts receivable - tenants',      'asset',     'accounts_receivable',       null, false),
    ('1200', 'Payments in transit',                'asset',     'payments_in_transit',       null, false),
    ('1500', 'Buildings and improvements',         'asset',     'buildings',                 null, false),
    ('1510', 'Land',                               'asset',     'land',                      null, false),
    ('1590', 'Accumulated depreciation',           'asset',     'accumulated_depreciation',  null, false),
    ('2000', 'Accounts payable',                   'liability', 'accounts_payable',          null, false),
    ('2100', 'Tenant security deposits held',      'liability', 'security_deposits_held',    null, false),
    ('2200', 'Prepaid rent',                       'liability', 'prepaid_rent',              null, false),
    ('2300', 'Mortgage notes payable',             'liability', 'mortgage_payable',          null, false),
    ('3000', 'Owner contributions',                'equity',    'owner_contributions',       null, false),
    ('3100', 'Owner distributions',                'equity',    'owner_distributions',       null, false),
    ('3900', 'Opening balance equity',             'equity',    'opening_balance_equity',    null, false),
    ('4000', 'Rent income',                        'income',    'rent_income',               3, false),
    ('4100', 'Late fee income',                    'income',    'late_fee_income',           3, false),
    ('4200', 'Other tenant income',                'income',    'other_income',              3, false),
    ('4300', 'Forfeited security deposits',        'income',    'deposit_forfeiture_income', 3, false),
    ('5000', 'Advertising',                        'expense',   'advertising',               5, false),
    ('5100', 'Auto and travel',                    'expense',   'auto_travel',               6, false),
    ('5200', 'Cleaning and maintenance',           'expense',   'cleaning_maintenance',      7, false),
    ('5300', 'Commissions',                        'expense',   'commissions',               8, false),
    ('5400', 'Insurance',                          'expense',   'insurance',                 9, false),
    ('5500', 'Legal and professional fees',        'expense',   'legal_professional',        10, false),
    ('5600', 'Management fees',                    'expense',   'management_fees',           11, false),
    ('5700', 'Mortgage interest',                  'expense',   'mortgage_interest',         12, false),
    ('5800', 'Other interest',                     'expense',   'other_interest',            13, false),
    ('5900', 'Repairs',                            'expense',   'repairs',                   14, false),
    ('6000', 'Supplies',                           'expense',   'supplies',                  15, false),
    ('6100', 'Property taxes',                     'expense',   'property_taxes',            16, false),
    ('6200', 'Utilities',                          'expense',   'utilities',                 17, false),
    ('6300', 'Depreciation',                       'expense',   'depreciation',              18, false),
    ('6400', 'Other expenses',                     'expense',   'other_expenses',            19, false),
    ('6500', 'Bank and payment processing fees',   'expense',   'payment_processing_fees',   19, false)
  ) as c(code, name, account_type, system_key, schedule_e_line, is_bank)
  on conflict (entity_id, code) do nothing;
end $$;

create or replace function public.entities_seed_chart() returns trigger
language plpgsql as $$
begin
  perform public.seed_chart_of_accounts(new.id);
  return new;
end $$;

create trigger entities_seed_chart
  after insert on public.entities
  for each row execute function public.entities_seed_chart();

-- System accounts are referenced by the posting engine; they cannot be retyped or rekeyed.
create or replace function public.protect_system_accounts() returns trigger
language plpgsql as $$
begin
  if old.system_key is not null and (
       new.system_key is distinct from old.system_key
    or new.account_type is distinct from old.account_type
    or new.entity_id is distinct from old.entity_id) then
    raise exception 'System account % cannot change key, type or entity', old.code;
  end if;
  return new;
end $$;

create trigger gl_accounts_protect_system
  before update on public.gl_accounts
  for each row execute function public.protect_system_accounts();

-- ---------------------------------------------------------------------------
-- Journal
-- ---------------------------------------------------------------------------

create table public.journal_entries (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null,
  entity_id         uuid not null,
  entry_date        date not null,
  memo              text,
  source_type       text not null check (source_type in (
                      'rent_charge', 'recurring_charge', 'late_fee', 'payment', 'payment_fee',
                      'deposit_charge', 'deposit_refund', 'deposit_applied',
                      'expense', 'bill', 'bill_payment',
                      'owner_contribution', 'owner_distribution',
                      'opening_balance', 'adjustment', 'reversal')),
  source_id         uuid,
  idempotency_key   text,
  reverses_entry_id uuid references public.journal_entries (id),
  created_by        uuid,
  created_at        timestamptz not null default now(),
  unique (id, entity_id),
  unique (entity_id, idempotency_key),
  foreign key (entity_id, workspace_id) references public.entities (id, workspace_id) on delete cascade
);

-- An entry can be reversed at most once.
create unique index journal_entries_single_reversal on public.journal_entries (reverses_entry_id)
  where reverses_entry_id is not null;
create index journal_entries_entity_date_idx on public.journal_entries (entity_id, entry_date);
create index journal_entries_source_idx on public.journal_entries (source_type, source_id);

create table public.journal_lines (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null,
  entity_id         uuid not null,
  journal_entry_id  uuid not null,
  gl_account_id     uuid not null,
  debit_cents       bigint not null default 0 check (debit_cents >= 0),
  credit_cents      bigint not null default 0 check (credit_cents >= 0),
  property_id       uuid references public.properties (id),
  unit_id           uuid references public.units (id),
  lease_id          uuid references public.leases (id),
  tenant_id         uuid references public.tenants (id),
  vendor_id         uuid references public.vendors (id),
  memo              text,
  check ((debit_cents > 0 and credit_cents = 0) or (credit_cents > 0 and debit_cents = 0)),
  foreign key (journal_entry_id, entity_id) references public.journal_entries (id, entity_id) on delete cascade,
  foreign key (gl_account_id, entity_id) references public.gl_accounts (id, entity_id)
);

create index journal_lines_entry_idx on public.journal_lines (journal_entry_id);
create index journal_lines_account_idx on public.journal_lines (gl_account_id);
create index journal_lines_lease_idx on public.journal_lines (lease_id) where lease_id is not null;
create index journal_lines_property_idx on public.journal_lines (property_id) where property_id is not null;
create index journal_lines_vendor_idx on public.journal_lines (vendor_id) where vendor_id is not null;

-- Entries must balance and have at least two lines (checked at commit).
create or replace function public.check_entry_balanced() returns trigger
language plpgsql as $$
declare
  v_entry_id uuid;
  v_debits   bigint;
  v_credits  bigint;
  v_lines    integer;
begin
  if tg_table_name = 'journal_entries' then
    v_entry_id := new.id;
  else
    v_entry_id := new.journal_entry_id;
  end if;
  -- Skip entries deleted later in the same transaction (e.g. workspace purge).
  if not exists (select 1 from public.journal_entries where id = v_entry_id) then
    return null;
  end if;
  select coalesce(sum(debit_cents), 0), coalesce(sum(credit_cents), 0), count(*)
    into v_debits, v_credits, v_lines
    from public.journal_lines where journal_entry_id = v_entry_id;
  if v_lines < 2 then
    raise exception 'Journal entry % must have at least two lines', v_entry_id using errcode = 'check_violation';
  end if;
  if v_debits <> v_credits then
    raise exception 'Journal entry % is out of balance: debits % <> credits %', v_entry_id, v_debits, v_credits
      using errcode = 'check_violation';
  end if;
  return null;
end $$;

create constraint trigger journal_entries_balanced
  after insert on public.journal_entries
  deferrable initially deferred
  for each row execute function public.check_entry_balanced();

create constraint trigger journal_lines_balanced
  after insert on public.journal_lines
  deferrable initially deferred
  for each row execute function public.check_entry_balanced();

-- Lines must reference properties/units/leases that belong to the same entity.
create or replace function public.check_line_dimensions() returns trigger
language plpgsql as $$
declare
  v_entry_workspace uuid;
begin
  select workspace_id into v_entry_workspace from public.journal_entries where id = new.journal_entry_id;
  if new.workspace_id <> v_entry_workspace then
    raise exception 'Journal line workspace does not match its entry';
  end if;
  if new.property_id is not null and not exists (
       select 1 from public.properties where id = new.property_id and entity_id = new.entity_id) then
    raise exception 'Property % does not belong to entity %', new.property_id, new.entity_id;
  end if;
  if new.unit_id is not null and not exists (
       select 1 from public.units u join public.properties p on p.id = u.property_id
        where u.id = new.unit_id and p.entity_id = new.entity_id
          and (new.property_id is null or p.id = new.property_id)) then
    raise exception 'Unit % does not belong to entity % / property %', new.unit_id, new.entity_id, new.property_id;
  end if;
  if new.lease_id is not null and not exists (
       select 1 from public.leases l join public.units u on u.id = l.unit_id
         join public.properties p on p.id = u.property_id
        where l.id = new.lease_id and p.entity_id = new.entity_id
          and (new.unit_id is null or u.id = new.unit_id)) then
    raise exception 'Lease % does not belong to entity % / unit %', new.lease_id, new.entity_id, new.unit_id;
  end if;
  if new.tenant_id is not null and not exists (
       select 1 from public.tenants where id = new.tenant_id and workspace_id = new.workspace_id) then
    raise exception 'Tenant % is not in this workspace', new.tenant_id;
  end if;
  if new.vendor_id is not null and not exists (
       select 1 from public.vendors where id = new.vendor_id and workspace_id = new.workspace_id) then
    raise exception 'Vendor % is not in this workspace', new.vendor_id;
  end if;
  return new;
end $$;

create trigger journal_lines_dimensions
  before insert on public.journal_lines
  for each row execute function public.check_line_dimensions();

-- Closed periods.
create or replace function public.check_period_open() returns trigger
language plpgsql as $$
declare
  v_closed date;
begin
  select books_closed_through into v_closed from public.entities where id = new.entity_id;
  if v_closed is not null and new.entry_date <= v_closed then
    raise exception 'Books for this entity are closed through %; post on a later date', v_closed
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger journal_entries_period_open
  before insert on public.journal_entries
  for each row execute function public.check_period_open();

-- Immutability. Only a deliberate purge (account deletion) may remove ledger rows:
--   set local app.allow_ledger_purge = 'on';
create or replace function public.prevent_ledger_mutation() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('app.allow_ledger_purge', true), '') = 'on' then
    return old;
  end if;
  raise exception 'Posted ledger records are immutable; post a reversing entry instead'
    using errcode = 'insufficient_privilege';
end $$;

create trigger journal_entries_immutable
  before update or delete on public.journal_entries
  for each row execute function public.prevent_ledger_mutation();

create trigger journal_lines_immutable
  before update or delete on public.journal_lines
  for each row execute function public.prevent_ledger_mutation();

-- ---------------------------------------------------------------------------
-- Posting API
-- ---------------------------------------------------------------------------

-- Post a balanced entry. p_lines is a JSON array of objects:
--   { "account": "<system_key or code>" | "gl_account_id": "<uuid>",
--     "debit_cents": int, "credit_cents": int,
--     "property_id", "unit_id", "lease_id", "tenant_id", "vendor_id", "memo" }
-- Returns the entry id. If p_idempotency_key was already used for this entity,
-- returns the existing entry id and posts nothing.
create or replace function public.post_journal_entry(
  p_entity_id       uuid,
  p_entry_date      date,
  p_source_type     text,
  p_lines           jsonb,
  p_memo            text default null,
  p_source_id       uuid default null,
  p_idempotency_key text default null
) returns uuid
language plpgsql
security invoker
as $$
declare
  v_workspace_id uuid;
  v_entry_id     uuid;
  v_line         jsonb;
  v_account_id   uuid;
begin
  select workspace_id into v_workspace_id from public.entities where id = p_entity_id;
  if v_workspace_id is null then
    raise exception 'Entity % not found', p_entity_id;
  end if;

  if p_idempotency_key is not null then
    select id into v_entry_id from public.journal_entries
     where entity_id = p_entity_id and idempotency_key = p_idempotency_key;
    if v_entry_id is not null then
      return v_entry_id;
    end if;
  end if;

  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 2 then
    raise exception 'A journal entry needs at least two lines';
  end if;

  insert into public.journal_entries (workspace_id, entity_id, entry_date, memo, source_type, source_id, idempotency_key, created_by)
  values (v_workspace_id, p_entity_id, p_entry_date, p_memo, p_source_type, p_source_id, p_idempotency_key, auth.uid())
  returning id into v_entry_id;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    if v_line ? 'gl_account_id' then
      v_account_id := (v_line ->> 'gl_account_id')::uuid;
    else
      select id into v_account_id from public.gl_accounts
       where entity_id = p_entity_id
         and (system_key = v_line ->> 'account' or code = v_line ->> 'account')
       order by (system_key = v_line ->> 'account') desc nulls last
       limit 1;
    end if;
    if v_account_id is null then
      raise exception 'Unknown GL account % for entity %', coalesce(v_line ->> 'account', v_line ->> 'gl_account_id'), p_entity_id;
    end if;

    insert into public.journal_lines (
      workspace_id, entity_id, journal_entry_id, gl_account_id, debit_cents, credit_cents,
      property_id, unit_id, lease_id, tenant_id, vendor_id, memo)
    values (
      v_workspace_id, p_entity_id, v_entry_id, v_account_id,
      coalesce((v_line ->> 'debit_cents')::bigint, 0),
      coalesce((v_line ->> 'credit_cents')::bigint, 0),
      (v_line ->> 'property_id')::uuid, (v_line ->> 'unit_id')::uuid, (v_line ->> 'lease_id')::uuid,
      (v_line ->> 'tenant_id')::uuid, (v_line ->> 'vendor_id')::uuid, v_line ->> 'memo');
  end loop;

  return v_entry_id;
end $$;

-- Reverse an entry by posting its mirror image. Returns the reversing entry id.
create or replace function public.reverse_journal_entry(
  p_entry_id   uuid,
  p_entry_date date,
  p_memo       text default null
) returns uuid
language plpgsql
security invoker
as $$
declare
  v_orig  public.journal_entries%rowtype;
  v_new   uuid;
begin
  select * into v_orig from public.journal_entries where id = p_entry_id;
  if v_orig.id is null then
    raise exception 'Journal entry % not found', p_entry_id;
  end if;
  if v_orig.source_type = 'reversal' then
    raise exception 'A reversal cannot itself be reversed; post a new entry instead';
  end if;
  if p_entry_date < v_orig.entry_date then
    raise exception 'Reversal date % is before the original entry date %', p_entry_date, v_orig.entry_date;
  end if;

  insert into public.journal_entries (workspace_id, entity_id, entry_date, memo, source_type, source_id, reverses_entry_id, created_by)
  values (v_orig.workspace_id, v_orig.entity_id, p_entry_date,
          coalesce(p_memo, 'Reversal of: ' || coalesce(v_orig.memo, v_orig.source_type)),
          'reversal', v_orig.source_id, v_orig.id, auth.uid())
  returning id into v_new;

  insert into public.journal_lines (
    workspace_id, entity_id, journal_entry_id, gl_account_id, debit_cents, credit_cents,
    property_id, unit_id, lease_id, tenant_id, vendor_id, memo)
  select workspace_id, entity_id, v_new, gl_account_id, credit_cents, debit_cents,
         property_id, unit_id, lease_id, tenant_id, vendor_id, memo
    from public.journal_lines where journal_entry_id = v_orig.id;

  return v_new;
end $$;
