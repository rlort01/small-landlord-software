-- Listing syndication: owners opt a published listing into the Zillow Rental
-- Network feed. Renters' replies come back by email to lead-<slug>@skippm.com
-- and land in the listing's leads.

alter table public.listings
  add column syndicate boolean not null default false;

alter table public.listing_leads
  add column source text not null default 'skippm' check (source in ('skippm', 'zillow', 'email'));

-- Every published, opted-in listing, for the feed. Service role only: the
-- route that serves the feed checks its own token.
create or replace function public.syndication_feed()
returns table (
  id uuid, slug text, title text, description text, rent_cents bigint, deposit_cents bigint,
  available_on date, lease_terms text, pets_policy text, amenities text[], show_street_address boolean,
  updated_at timestamptz, property_type text, address_line1 text, city text, state text, postal_code text,
  unit_label text, bedrooms numeric, bathrooms numeric, square_feet integer, photos text[]
)
language sql stable security definer set search_path = public as $$
  select l.id, l.slug, l.title, l.description, l.rent_cents, l.deposit_cents,
         l.available_on, l.lease_terms, l.pets_policy, l.amenities, l.show_street_address,
         l.updated_at, p.property_type, p.address_line1, p.city, p.state, p.postal_code,
         u.label, u.bedrooms, u.bathrooms, u.square_feet,
         coalesce((select array_agg(ph.storage_path order by ph.sort_order, ph.created_at)
                     from public.listing_photos ph where ph.listing_id = l.id), '{}')
    from public.listings l
    join public.properties p on p.id = l.property_id
    join public.units u on u.id = l.unit_id
   where l.status = 'published' and l.syndicate
   order by l.updated_at desc
$$;

-- A lead that arrived by email (from Zillow or a renter replying to an ad).
create or replace function public.record_email_lead(
  p_slug text, p_name text, p_email text, p_message text, p_source text default 'email'
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  l public.listings%rowtype;
  v_id uuid;
  v_name text := left(coalesce(nullif(trim(p_name), ''), split_part(p_email, '@', 1)), 120);
begin
  select * into l from public.listings where slug = p_slug and status = 'published';
  if not found then return null; end if;
  if p_source not in ('zillow', 'email') then p_source := 'email'; end if;
  -- One lead per sender per listing per day; later emails add to the message.
  select id into v_id from public.listing_leads
   where listing_id = l.id and email = lower(trim(p_email)) and created_at > now() - interval '1 day';
  if v_id is not null then
    update public.listing_leads
       set message = left(coalesce(message || E'\n\n', '') || coalesce(p_message, ''), 2000)
     where id = v_id;
    return v_id;
  end if;
  insert into public.listing_leads (workspace_id, listing_id, name, email, message, source)
  values (l.workspace_id, l.id, v_name, lower(trim(p_email)), left(nullif(trim(p_message), ''), 2000), p_source)
  returning id into v_id;
  perform private.notify_owners(l.workspace_id, 'lead_new',
    'New inquiry' || case when p_source = 'zillow' then ' from Zillow: ' else ': ' end || v_name || ' (' || l.title || ')',
    left(coalesce(p_message, ''), 200), '/app/listings/' || l.id);
  return v_id;
end $$;

revoke execute on function public.syndication_feed(), public.record_email_lead(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.syndication_feed(), public.record_email_lead(text, text, text, text, text) to service_role;
