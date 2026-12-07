-- Vendor management: contact and W-9 details for 1099-NEC filing.
-- Only the last four digits of a TIN are kept; the full number stays on the
-- paper/PDF W-9 the owner already has.

alter table public.vendors
  add column contact_name      text,
  add column address_line1     text,
  add column address_line2     text,
  add column city              text,
  add column state             char(2),
  add column postal_code       text,
  add column legal_name        text,
  add column tax_classification text check (tax_classification in
    ('individual', 'single_member_llc', 'c_corporation', 's_corporation', 'partnership', 'llc', 'trust_estate', 'other')),
  add column tin_last4         char(4) check (tin_last4 ~ '^[0-9]{4}$'),
  add column notes             text,
  add column archived_at       timestamptz;

create or replace function public.guard_vendor_delete() returns trigger
language plpgsql set search_path = public as $$
begin
  if exists (select 1 from public.journal_lines where vendor_id = old.id)
     or exists (select 1 from public.bills where vendor_id = old.id) then
    raise exception 'Vendor has payment history; archive it instead of deleting'
      using errcode = 'foreign_key_violation';
  end if;
  return old;
end $$;

create trigger vendors_guard_delete
  before delete on public.vendors
  for each row execute function public.guard_vendor_delete();

revoke execute on function public.guard_vendor_delete() from public, anon, authenticated;
