-- Moov ACH rent payments: the tenant's and owner's Moov accounts.
-- These ids decide where rent is pulled from and paid to, so only the server
-- (service role) may set them, never a signed-in user directly.

alter table public.tenants
  add column moov_account_id text,
  add column moov_bank_label text;

alter table public.entities
  add column moov_invite_code text,
  add column moov_invite_link text;

create unique index tenants_moov_account_idx on public.tenants (moov_account_id) where moov_account_id is not null;
create unique index entities_moov_account_idx on public.entities (moov_account_id) where moov_account_id is not null;
create index payments_provider_ref_idx on public.payments (provider_ref) where provider_ref is not null;

create or replace function public.guard_tenant_moov() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.moov_account_id := null; new.moov_bank_label := null;
    elsif new.moov_account_id is distinct from old.moov_account_id
       or new.moov_bank_label is distinct from old.moov_bank_label then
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
    elsif new.moov_account_id is distinct from old.moov_account_id
       or new.moov_invite_code is distinct from old.moov_invite_code
       or new.moov_invite_link is distinct from old.moov_invite_link then
      raise exception 'Payout details change through payout setup only' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end $$;

create trigger tenants_guard_moov before insert or update on public.tenants
  for each row execute function public.guard_tenant_moov();
create trigger entities_guard_moov before insert or update on public.entities
  for each row execute function public.guard_entity_moov();

revoke execute on function public.guard_tenant_moov(), public.guard_entity_moov() from public, anon, authenticated;
