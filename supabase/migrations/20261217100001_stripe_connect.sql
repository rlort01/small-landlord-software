-- Rent collection moves from Moov to Stripe Connect.
-- Each owner (entity) gets a Stripe connected account that rent is paid into;
-- each tenant gets a Stripe customer. Like the Moov ids before them, these
-- decide where money goes, so only the server (service role) may set them.
-- The old moov_* columns stay (unused) so this migration drops nothing.

alter table public.entities
  add column stripe_account_id    text,
  add column stripe_payouts_ready boolean not null default false;

alter table public.tenants
  add column stripe_customer_id text;

create unique index entities_stripe_account_idx on public.entities (stripe_account_id) where stripe_account_id is not null;
create unique index tenants_stripe_customer_idx on public.tenants (stripe_customer_id) where stripe_customer_id is not null;

create or replace function public.guard_tenant_moov() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.moov_account_id := null; new.moov_bank_label := null; new.stripe_customer_id := null;
    elsif new.moov_account_id is distinct from old.moov_account_id
       or new.moov_bank_label is distinct from old.moov_bank_label
       or new.stripe_customer_id is distinct from old.stripe_customer_id then
      raise exception 'Bank payment details change through payment setup only' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end $$;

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

revoke execute on function public.guard_tenant_moov(), public.guard_entity_moov() from public, anon, authenticated;
