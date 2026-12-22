-- Fixes from the December 2026 review: ledger dates in the business time zone,
-- simulated payments closed off once an owner takes real ones, safe webhook
-- retries, 1099 totals by payment date, and deletable message senders.

-- Today in the business time zone. The server's current_date is UTC, which dated
-- evening payments tomorrow. The app uses the same zone (src/lib/format.ts).
create or replace function private.business_today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'America/New_York')::date
$$;
revoke execute on function private.business_today() from public, anon;
grant execute on function private.business_today() to authenticated, service_role;

alter table public.inspections alter column inspection_date set default private.business_today();

-- Same as before, except: posts on the business date, and a sandbox payment can't
-- be settled for an owner whose real Stripe payouts are on. Without that, a tenant
-- could mark rent paid without paying.
create or replace function public.settle_payment(p_payment_id uuid, p_provider_ref text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  p public.payments%rowtype;
  v_entity uuid; v_property uuid; v_unit uuid; v_entry uuid; v_real_payouts boolean;
begin
  select * into p from public.payments where id = p_payment_id for update;
  if not found then raise exception 'Payment not found'; end if;
  if p.status = 'succeeded' then return p.journal_entry_id; end if;
  if p.status in ('failed', 'returned', 'canceled') then raise exception 'Payment is %', p.status; end if;

  select pr.entity_id, pr.id, u.id, en.stripe_payouts_ready into v_entity, v_property, v_unit, v_real_payouts
    from public.leases le join public.units u on u.id = le.unit_id join public.properties pr on pr.id = u.property_id
    join public.entities en on en.id = pr.entity_id
   where le.id = p.lease_id;

  if not private.is_service_role() then
    if p.provider <> 'sandbox'
       or v_real_payouts
       or (select billing_mode from public.workspaces where id = p.workspace_id) <> 'sandbox'
       or not (private.is_workspace_writer(p.workspace_id)
               or exists (select 1 from public.tenants t where t.id = p.tenant_id and t.user_id = auth.uid())) then
      raise exception 'Not allowed to settle this payment' using errcode = 'insufficient_privilege';
    end if;
  end if;

  v_entry := public.post_journal_entry(
    v_entity, private.business_today(), 'payment',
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

-- Same as before, except: calling it again for a payment that already ended does
-- nothing. Stripe repeats events, and a second reversal always failed.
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
  if p.status in ('failed', 'returned', 'canceled') then return; end if;
  -- A returned payment that was already posted is reversed in the ledger, never before its own date.
  if p.journal_entry_id is not null then
    perform public.reverse_journal_entry(
      p.journal_entry_id,
      greatest(private.business_today(), (select entry_date from public.journal_entries where id = p.journal_entry_id)),
      'Payment ' || p_status || ': ' || coalesce(p_reason, ''));
  end if;
  update public.payments set status = p_status, failure_reason = p_reason where id = p.id;
end $$;

-- Vendor payments for 1099-NEC review, by the date the vendor was paid. A bill
-- counts when it's paid (its accounts payable line), not when it's entered, so an
-- unpaid bill or one paid in January isn't reported in the wrong year. Reversals
-- follow the entry they undo.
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
left join public.journal_entries undone on undone.id = e.reverses_entry_id
join public.gl_accounts a on a.id = l.gl_account_id
where (a.account_type = 'expense' or a.system_key = 'accounts_payable')
  and coalesce(undone.source_type, e.source_type) <> 'bill'
group by v.id, extract(year from e.entry_date);

-- The foreign key clears the sender when a login is deleted, so the column must
-- allow null; otherwise anyone who ever sent a message couldn't be deleted.
alter table public.messages alter column sender_user_id drop not null;
