-- Rent collection moves from Moov to Stripe Connect.
--
-- Each owner (entity) gets a Stripe connected account. Rent is charged
-- directly on that account (direct charges), so the owner is the merchant:
-- Stripe takes its fees from the owner, and refunds, ACH returns and disputes
-- come out of the owner's Stripe balance (Stripe, not SkipPM, backs any
-- unrecoverable negative balance). Like the Moov ids before them, the Stripe
-- account id and its ready flag decide where money goes, so only the server
-- (service role) may set them. The old moov_* columns stay (unused) so this
-- migration drops nothing.

alter table public.entities
  add column stripe_account_id    text,
  add column stripe_payouts_ready boolean not null default false,
  -- The owner may pass Stripe's bank (ACH) fee on to tenants as a separate line.
  add column ach_fee_to_tenant    boolean not null default false;

create unique index entities_stripe_account_idx on public.entities (stripe_account_id) where stripe_account_id is not null;

create or replace function public.guard_entity_moov() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.moov_account_id := null; new.moov_invite_code := null; new.moov_invite_link := null;
      new.stripe_account_id := null; new.stripe_payouts_ready := false;
    elsif new.moov_account_id is distinct from old.moov_account_id
       or new.moov_invite_code is distinct from old.moov_invite_code
       or new.moov_invite_link is distinct from old.moov_invite_link
       or new.stripe_account_id is distinct from old.stripe_account_id
       or new.stripe_payouts_ready is distinct from old.stripe_payouts_ready then
      raise exception 'Payout details change through payout setup only' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end $$;

revoke execute on function public.guard_entity_moov() from public, anon, authenticated;

-- Disputes and late bank returns on rent, recorded from Stripe webhooks so the
-- owner sees them in SkipPM. The owner responds in their Stripe dashboard.
create table public.rent_disputes (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references public.workspaces (id) on delete cascade,
  payment_id        uuid not null references public.payments (id) on delete cascade,
  entity_id         uuid references public.entities (id) on delete set null,
  stripe_dispute_id text not null unique,
  amount_cents      bigint not null check (amount_cents >= 0),
  reason            text,
  status            text not null,
  evidence_due_by   timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index rent_disputes_workspace_idx on public.rent_disputes (workspace_id, created_at desc);

alter table public.rent_disputes enable row level security;
create policy rent_disputes_select on public.rent_disputes for select to authenticated
  using (private.is_workspace_member(workspace_id));
grant select on public.rent_disputes to authenticated;
grant select, insert, update, delete on public.rent_disputes to service_role;
