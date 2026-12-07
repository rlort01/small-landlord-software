-- Removing units. A unit that was added by mistake (no leases, no ledger
-- lines) can be deleted outright. A unit with any history is archived
-- instead: it disappears from the rent roll and stops counting toward the
-- plan's door limit, but its leases and ledger stay intact for taxes.

create or replace function public.guard_unit_changes() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.leases where unit_id = old.id)
       or exists (select 1 from public.journal_lines where unit_id = old.id) then
      raise exception 'Unit has lease or ledger history; archive it instead of deleting'
        using errcode = 'foreign_key_violation';
    end if;
    return old;
  end if;

  -- Archiving: the unit must not have an active lease.
  if new.archived_at is not null and old.archived_at is null
     and exists (select 1 from public.leases where unit_id = new.id and status = 'active') then
    raise exception 'Unit has an active lease; end the lease before archiving the unit'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger units_guard_delete
  before delete on public.units
  for each row execute function public.guard_unit_changes();

create trigger units_guard_archive
  before update of archived_at on public.units
  for each row execute function public.guard_unit_changes();

-- No new or reactivated leases on an archived unit.
create or replace function public.guard_lease_unit_active() returns trigger
language plpgsql as $$
begin
  if new.status in ('draft', 'active')
     and exists (select 1 from public.units where id = new.unit_id and archived_at is not null) then
    raise exception 'Unit is archived; restore it before adding a lease'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger leases_guard_archived_unit
  before insert or update of status, unit_id on public.leases
  for each row execute function public.guard_lease_unit_active();

revoke execute on function public.guard_unit_changes() from public, anon, authenticated;
revoke execute on function public.guard_lease_unit_active() from public, anon, authenticated;
alter function public.guard_unit_changes() set search_path = public;
alter function public.guard_lease_unit_active() set search_path = public;
