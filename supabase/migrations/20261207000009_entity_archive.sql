-- Removing entities (owners / LLCs), with the same rules as units.
-- An entity with no ledger entries and no leases (added by mistake) is
-- deleted together with its unused properties and units. Anything else is
-- archived: the entity, its properties and its units drop out of lists,
-- the rent roll and the door count, but the books stay for taxes.
-- Restoring brings back exactly what the archive hid.

alter table public.entities add column archived_at timestamptz;

create or replace function public.guard_entity_changes() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.journal_entries where entity_id = old.id)
       or exists (select 1 from public.leases le
                    join public.units u on u.id = le.unit_id
                    join public.properties p on p.id = u.property_id
                   where p.entity_id = old.id) then
      raise exception 'Entity has lease or ledger history; archive it instead of deleting'
        using errcode = 'foreign_key_violation';
    end if;
    delete from public.units u using public.properties p
     where u.property_id = p.id and p.entity_id = old.id;
    delete from public.properties where entity_id = old.id;
    return old;
  end if;

  if new.archived_at is not null and old.archived_at is null then
    if exists (select 1 from public.leases le
                 join public.units u on u.id = le.unit_id
                 join public.properties p on p.id = u.property_id
                where p.entity_id = new.id and le.status = 'active') then
      raise exception 'Entity has active leases; end them before archiving the entity'
        using errcode = 'check_violation';
    end if;
    update public.units u set archived_at = new.archived_at
      from public.properties p
     where u.property_id = p.id and p.entity_id = new.id and u.archived_at is null;
    update public.properties set archived_at = new.archived_at
     where entity_id = new.id and archived_at is null;
  elsif new.archived_at is null and old.archived_at is not null then
    update public.properties set archived_at = null
     where entity_id = new.id and archived_at = old.archived_at;
    update public.units u set archived_at = null
      from public.properties p
     where u.property_id = p.id and p.entity_id = new.id and u.archived_at = old.archived_at;
  end if;
  return new;
end $$;

create trigger entities_guard_delete
  before delete on public.entities
  for each row execute function public.guard_entity_changes();

create trigger entities_guard_archive
  after update of archived_at on public.entities
  for each row execute function public.guard_entity_changes();

revoke execute on function public.guard_entity_changes() from public, anon, authenticated;
alter function public.guard_entity_changes() set search_path = public;
