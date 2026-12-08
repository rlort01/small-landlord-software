-- Inspections (move-in, move-out, routine) done on a phone at the property,
-- with room-by-room conditions and photos; and bank feeds: transactions
-- imported from a bank (CSV/OFX file now, Plaid when keys are set), matched
-- against the books, plus saved statement reconciliations.
-- Non-destructive only: creates tables, policies and grants.

-- ---------------------------------------------------------------------------
-- Inspections
-- ---------------------------------------------------------------------------
create table public.inspections (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null,
  property_id    uuid not null,
  unit_id        uuid,
  lease_id       uuid references public.leases (id),
  kind           text not null default 'routine' check (kind in ('move_in', 'move_out', 'routine', 'annual', 'drive_by')),
  status         text not null default 'in_progress' check (status in ('in_progress', 'completed')),
  inspection_date date not null default current_date,
  inspector_name text,
  notes          text,
  tenant_present boolean not null default false,
  completed_at   timestamptz,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (property_id, workspace_id) references public.properties (id, workspace_id) on delete cascade,
  foreign key (unit_id, workspace_id) references public.units (id, workspace_id) on delete cascade,
  check (status <> 'completed' or completed_at is not null)
);
create index inspections_property_idx on public.inspections (property_id, inspection_date desc);
create index inspections_unit_idx on public.inspections (unit_id) where unit_id is not null;

create table public.inspection_items (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null,
  inspection_id  uuid not null,
  area           text not null check (length(trim(area)) > 0),
  item           text not null check (length(trim(item)) > 0),
  condition      text check (condition in ('good', 'fair', 'poor', 'damaged', 'na')),
  notes          text,
  sort_order     int not null default 0,
  updated_at     timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (inspection_id, workspace_id) references public.inspections (id, workspace_id) on delete cascade
);
create index inspection_items_inspection_idx on public.inspection_items (inspection_id, sort_order);

-- Photos live in the private "documents" bucket under <workspace_id>/inspections/<inspection_id>/...
create table public.inspection_photos (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null,
  inspection_id  uuid not null,
  item_id        uuid,
  storage_path   text not null unique check (storage_path like workspace_id::text || '/inspections/%'),
  caption        text,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  foreign key (inspection_id, workspace_id) references public.inspections (id, workspace_id) on delete cascade,
  foreign key (item_id, workspace_id) references public.inspection_items (id, workspace_id) on delete cascade
);
create index inspection_photos_inspection_idx on public.inspection_photos (inspection_id);

create or replace function public.inspections_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  if new.unit_id is not null and not exists (
       select 1 from public.units where id = new.unit_id and property_id = new.property_id) then
    raise exception 'Unit does not belong to this property' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger inspections_touch before insert or update on public.inspections
  for each row execute function public.inspections_touch();

create or replace function public.inspection_items_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger inspection_items_touch before update on public.inspection_items
  for each row execute function public.inspection_items_touch();

alter table public.inspections enable row level security;
alter table public.inspection_items enable row level security;
alter table public.inspection_photos enable row level security;

create policy inspections_member_select on public.inspections for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy inspections_writer_insert on public.inspections for insert to authenticated
  with check (private.is_workspace_writer(workspace_id));
create policy inspections_writer_update on public.inspections for update to authenticated
  using (private.is_workspace_writer(workspace_id)) with check (private.is_workspace_writer(workspace_id));
create policy inspections_writer_delete on public.inspections for delete to authenticated
  using (private.is_workspace_writer(workspace_id));

create policy inspection_items_member_select on public.inspection_items for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy inspection_items_writer_insert on public.inspection_items for insert to authenticated
  with check (private.is_workspace_writer(workspace_id));
create policy inspection_items_writer_update on public.inspection_items for update to authenticated
  using (private.is_workspace_writer(workspace_id)) with check (private.is_workspace_writer(workspace_id));
create policy inspection_items_writer_delete on public.inspection_items for delete to authenticated
  using (private.is_workspace_writer(workspace_id));

create policy inspection_photos_member_select on public.inspection_photos for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy inspection_photos_writer_insert on public.inspection_photos for insert to authenticated
  with check (private.is_workspace_writer(workspace_id));
create policy inspection_photos_writer_delete on public.inspection_photos for delete to authenticated
  using (private.is_workspace_writer(workspace_id));

grant select, insert, update, delete on public.inspections, public.inspection_items to authenticated;
grant select, insert, delete on public.inspection_photos to authenticated;
grant select, insert, update, delete on public.inspections, public.inspection_items, public.inspection_photos to service_role;

-- ---------------------------------------------------------------------------
-- Bank feeds
-- ---------------------------------------------------------------------------

-- Plaid connections. The access token is stored encrypted (AES-GCM) with a
-- server-only key, so the database row alone can't be used to reach the bank.
create table public.plaid_items (
  id                  uuid primary key default gen_random_uuid(),
  workspace_id        uuid not null references public.workspaces (id) on delete cascade,
  entity_id           uuid not null,
  item_id             text not null unique,
  access_token_enc    text not null,
  institution_name    text,
  sync_cursor         text,
  created_at          timestamptz not null default now(),
  foreign key (entity_id, workspace_id) references public.entities (id, workspace_id) on delete cascade
);
alter table public.plaid_items enable row level security;
create policy plaid_items_writer_select on public.plaid_items for select to authenticated
  using (private.is_workspace_writer(workspace_id));
create policy plaid_items_writer_insert on public.plaid_items for insert to authenticated
  with check (private.is_workspace_writer(workspace_id));
create policy plaid_items_writer_update on public.plaid_items for update to authenticated
  using (private.is_workspace_writer(workspace_id)) with check (private.is_workspace_writer(workspace_id));
grant select, insert, update on public.plaid_items to authenticated;
grant select, insert, update, delete on public.plaid_items to service_role;

-- One bank account feeding one bank/cash account in an entity's books.
create table public.bank_feeds (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null,
  entity_id        uuid not null,
  gl_account_id    uuid not null references public.gl_accounts (id),
  name             text not null check (length(trim(name)) > 0),
  institution_name text,
  mask             text check (mask ~ '^[0-9]{2,4}$'),
  provider         text not null default 'file' check (provider in ('file', 'plaid')),
  plaid_item_id    uuid references public.plaid_items (id) on delete set null,
  plaid_account_id text,
  last_synced_at   timestamptz,
  archived_at      timestamptz,
  created_at       timestamptz not null default now(),
  unique (id, workspace_id),
  unique (gl_account_id),
  foreign key (entity_id, workspace_id) references public.entities (id, workspace_id) on delete cascade
);

create table public.bank_transactions (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null,
  entity_id        uuid not null,
  feed_id          uuid not null,
  posted_on        date not null,
  -- Positive = money into the account, negative = money out.
  amount_cents     bigint not null check (amount_cents <> 0),
  description      text not null,
  external_id      text not null,
  status           text not null default 'unmatched' check (status in ('unmatched', 'matched', 'excluded')),
  journal_entry_id uuid references public.journal_entries (id),
  matched_at       timestamptz,
  matched_by       uuid,
  created_at       timestamptz not null default now(),
  unique (feed_id, external_id),
  foreign key (feed_id, workspace_id) references public.bank_feeds (id, workspace_id) on delete cascade,
  check (status <> 'matched' or journal_entry_id is not null)
);
create index bank_transactions_feed_idx on public.bank_transactions (feed_id, status, posted_on desc);
-- A journal entry clears at most one bank transaction.
create unique index bank_transactions_entry_once on public.bank_transactions (journal_entry_id)
  where journal_entry_id is not null and status = 'matched';

create table public.bank_reconciliations (
  id                      uuid primary key default gen_random_uuid(),
  workspace_id            uuid not null,
  entity_id               uuid not null,
  gl_account_id           uuid not null references public.gl_accounts (id),
  statement_date          date not null,
  statement_balance_cents bigint not null,
  book_balance_cents      bigint not null,
  notes                   text,
  reconciled_by           uuid default auth.uid(),
  created_at              timestamptz not null default now(),
  foreign key (entity_id, workspace_id) references public.entities (id, workspace_id) on delete cascade
);
create index bank_reconciliations_account_idx on public.bank_reconciliations (gl_account_id, statement_date desc);

alter table public.bank_feeds enable row level security;
alter table public.bank_transactions enable row level security;
alter table public.bank_reconciliations enable row level security;

create policy bank_feeds_member_select on public.bank_feeds for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy bank_feeds_writer_insert on public.bank_feeds for insert to authenticated
  with check (private.is_workspace_writer(workspace_id));
create policy bank_feeds_writer_update on public.bank_feeds for update to authenticated
  using (private.is_workspace_writer(workspace_id)) with check (private.is_workspace_writer(workspace_id));

create policy bank_transactions_member_select on public.bank_transactions for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy bank_transactions_writer_insert on public.bank_transactions for insert to authenticated
  with check (private.is_workspace_writer(workspace_id));
create policy bank_transactions_writer_update on public.bank_transactions for update to authenticated
  using (private.is_workspace_writer(workspace_id)) with check (private.is_workspace_writer(workspace_id));

create policy bank_reconciliations_member_select on public.bank_reconciliations for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy bank_reconciliations_writer_insert on public.bank_reconciliations for insert to authenticated
  with check (private.is_workspace_writer(workspace_id));

grant select, insert, update on public.bank_feeds, public.bank_transactions to authenticated;
grant select, insert on public.bank_reconciliations to authenticated;
grant select, insert, update, delete on public.bank_feeds, public.bank_transactions, public.bank_reconciliations to service_role;
