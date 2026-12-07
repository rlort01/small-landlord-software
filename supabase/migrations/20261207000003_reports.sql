-- Reporting views. All use security_invoker so row level security applies
-- to the caller.

-- Balance of every GL account, signed to its normal side (positive = normal).
create or replace view public.gl_account_balances
with (security_invoker = true) as
select
  a.id            as gl_account_id,
  a.workspace_id,
  a.entity_id,
  a.code,
  a.name,
  a.account_type,
  a.system_key,
  coalesce(sum(l.debit_cents), 0)::bigint  as debit_cents,
  coalesce(sum(l.credit_cents), 0)::bigint as credit_cents,
  (public.gl_normal_sign(a.account_type) * (coalesce(sum(l.debit_cents), 0) - coalesce(sum(l.credit_cents), 0)))::bigint
                  as balance_cents
from public.gl_accounts a
left join public.journal_lines l on l.gl_account_id = a.id
group by a.id;

-- Tenant ledger: every receivable and deposit movement on a lease, with running balance.
create or replace view public.lease_ledger
with (security_invoker = true) as
select
  l.lease_id,
  l.workspace_id,
  l.entity_id,
  e.id              as journal_entry_id,
  e.entry_date,
  e.source_type,
  coalesce(l.memo, e.memo) as description,
  l.debit_cents     as charge_cents,
  l.credit_cents    as payment_cents,
  sum(l.debit_cents - l.credit_cents) over (
    partition by l.lease_id order by e.entry_date, e.created_at, l.id
  )::bigint         as balance_cents
from public.journal_lines l
join public.journal_entries e on e.id = l.journal_entry_id
join public.gl_accounts a on a.id = l.gl_account_id
where a.system_key = 'accounts_receivable' and l.lease_id is not null;

-- Current amounts per lease: balance due (AR) and deposit held (liability).
create or replace view public.lease_balances
with (security_invoker = true) as
select
  le.id as lease_id,
  le.workspace_id,
  coalesce(sum(case when a.system_key = 'accounts_receivable' then l.debit_cents - l.credit_cents end), 0)::bigint
    as balance_due_cents,
  coalesce(sum(case when a.system_key = 'security_deposits_held' then l.credit_cents - l.debit_cents end), 0)::bigint
    as deposit_held_cents,
  coalesce(sum(case when a.system_key = 'prepaid_rent' then l.credit_cents - l.debit_cents end), 0)::bigint
    as prepaid_cents
from public.leases le
left join public.journal_lines l on l.lease_id = le.id
left join public.gl_accounts a on a.id = l.gl_account_id
group by le.id;

-- Rent roll: one row per unit with its active lease (if any).
create or replace view public.rent_roll
with (security_invoker = true) as
select
  u.workspace_id,
  p.entity_id,
  p.id          as property_id,
  p.name        as property_name,
  u.id          as unit_id,
  u.label       as unit_label,
  le.id         as lease_id,
  le.start_date,
  le.end_date,
  le.rent_cents,
  u.market_rent_cents,
  coalesce(lb.balance_due_cents, 0)  as balance_due_cents,
  coalesce(lb.deposit_held_cents, 0) as deposit_held_cents,
  (le.id is null) as is_vacant,
  (select string_agg(t.first_name || ' ' || t.last_name, ', ' order by lt.is_primary desc, t.last_name)
     from public.lease_tenants lt join public.tenants t on t.id = lt.tenant_id
    where lt.lease_id = le.id) as tenant_names
from public.units u
join public.properties p on p.id = u.property_id
left join public.leases le on le.unit_id = u.id and le.status = 'active'
left join public.lease_balances lb on lb.lease_id = le.id
where u.archived_at is null and p.archived_at is null;

-- Schedule E amounts by entity, property and tax year. Income is credit-normal,
-- expenses debit-normal; both returned as positive amounts. Lines without a
-- property are reported with property_id null (allocate across properties
-- when preparing the return).
create or replace view public.schedule_e_summary
with (security_invoker = true) as
select
  l.workspace_id,
  l.entity_id,
  l.property_id,
  extract(year from e.entry_date)::integer as tax_year,
  a.schedule_e_line,
  a.account_type,
  (public.gl_normal_sign(a.account_type) * sum(l.debit_cents - l.credit_cents))::bigint as amount_cents
from public.journal_lines l
join public.journal_entries e on e.id = l.journal_entry_id
join public.gl_accounts a on a.id = l.gl_account_id
where a.schedule_e_line is not null
group by l.workspace_id, l.entity_id, l.property_id, extract(year from e.entry_date), a.schedule_e_line, a.account_type;

-- Vendor payments for 1099-NEC review (expense debits tagged to a vendor).
create or replace view public.vendor_1099_totals
with (security_invoker = true) as
select
  v.workspace_id,
  v.id   as vendor_id,
  v.name as vendor_name,
  v.is_1099_eligible,
  v.w9_received_at,
  extract(year from e.entry_date)::integer as tax_year,
  sum(l.debit_cents - l.credit_cents)::bigint as paid_cents
from public.vendors v
join public.journal_lines l on l.vendor_id = v.id
join public.journal_entries e on e.id = l.journal_entry_id
join public.gl_accounts a on a.id = l.gl_account_id
where a.account_type = 'expense'
group by v.id, extract(year from e.entry_date);
