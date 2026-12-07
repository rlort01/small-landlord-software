-- Owner accounting: bills (accounts payable), a transaction register view,
-- and a profit-and-loss function. Everything posts through the existing
-- double-entry ledger; bills only track what is still owed.

create table public.bills (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null,
  entity_id          uuid not null,
  vendor_id          uuid,
  payee              text not null check (length(trim(payee)) > 0),
  bill_date          date not null,
  due_date           date,
  amount_cents       bigint not null check (amount_cents > 0),
  expense_account_id uuid not null,
  property_id        uuid references public.properties (id),
  memo               text,
  status             text not null default 'open' check (status in ('open', 'paid', 'void')),
  journal_entry_id   uuid references public.journal_entries (id),
  paid_on            date,
  payment_entry_id   uuid references public.journal_entries (id),
  created_at         timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (entity_id, workspace_id) references public.entities (id, workspace_id) on delete restrict,
  foreign key (vendor_id, workspace_id) references public.vendors (id, workspace_id) on delete restrict,
  foreign key (expense_account_id, entity_id) references public.gl_accounts (id, entity_id),
  check (status <> 'paid' or (paid_on is not null and payment_entry_id is not null))
);

create index bills_entity_status_idx on public.bills (entity_id, status);
create index bills_vendor_idx on public.bills (vendor_id) where vendor_id is not null;

alter table public.bills enable row level security;
create policy bills_select on public.bills for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy bills_insert on public.bills for insert to authenticated
  with check (private.is_workspace_writer(workspace_id));
create policy bills_update on public.bills for update to authenticated
  using (private.is_workspace_writer(workspace_id)) with check (private.is_workspace_writer(workspace_id));

grant select, insert, update on public.bills to authenticated;
grant select, insert, update, delete on public.bills to service_role;

-- Every ledger line with its entry and account, for registers and reports.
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
  e.created_at
from public.journal_lines l
join public.journal_entries e on e.id = l.journal_entry_id
join public.gl_accounts a on a.id = l.gl_account_id;

grant select on public.ledger_lines to authenticated, service_role;

-- Income and expense totals per account for a date range (positive = normal side).
create or replace function public.profit_and_loss(p_entity_id uuid, p_from date, p_to date, p_property_id uuid default null)
returns table (
  gl_account_id uuid, code text, name text, account_type text, schedule_e_line smallint, amount_cents bigint
)
language sql stable security invoker set search_path = public as $$
  select a.id, a.code, a.name, a.account_type, a.schedule_e_line,
         (public.gl_normal_sign(a.account_type) * sum(l.debit_cents - l.credit_cents))::bigint
    from public.journal_lines l
    join public.journal_entries e on e.id = l.journal_entry_id
    join public.gl_accounts a on a.id = l.gl_account_id
   where l.entity_id = p_entity_id
     and a.account_type in ('income', 'expense')
     and e.entry_date between p_from and p_to
     and (p_property_id is null or l.property_id = p_property_id)
   group by a.id
  having sum(l.debit_cents - l.credit_cents) <> 0
   order by a.code
$$;

revoke execute on function public.profit_and_loss(uuid, date, date, uuid) from public, anon;
grant execute on function public.profit_and_loss(uuid, date, date, uuid) to authenticated, service_role;

-- Accounts can be archived but never deleted once used; system accounts never.
create or replace function public.guard_gl_account_delete() returns trigger
language plpgsql set search_path = public as $$
begin
  -- Cascades from deleting an unused entity (guarded by guard_entity_changes).
  if pg_trigger_depth() > 1 then
    return old;
  end if;
  if old.system_key is not null then
    raise exception 'System account % cannot be deleted', old.code using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.journal_lines where gl_account_id = old.id)
     or exists (select 1 from public.bills where expense_account_id = old.id) then
    raise exception 'Account % has transactions; archive it instead of deleting', old.code
      using errcode = 'foreign_key_violation';
  end if;
  return old;
end $$;

create trigger gl_accounts_guard_delete
  before delete on public.gl_accounts
  for each row execute function public.guard_gl_account_delete();

revoke execute on function public.guard_gl_account_delete() from public, anon, authenticated;
