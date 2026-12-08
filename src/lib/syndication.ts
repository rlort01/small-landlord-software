/**
 * Listing feed for the Zillow Rental Network (Zillow, Trulia, HotPads), in
 * Zillow's rental feed XML ("hotPadsItems"). Zillow reviews and tests each
 * provider's feed before it goes live, so element details may change in that
 * review; keep the mapping here in one place.
 */
export interface FeedListing {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  rent_cents: number;
  deposit_cents: number | null;
  available_on: string | null;
  lease_terms: string | null;
  pets_policy: string | null;
  amenities: string[];
  show_street_address: boolean;
  updated_at: string;
  property_type: string;
  address_line1: string;
  city: string;
  state: string;
  postal_code: string;
  unit_label: string;
  bedrooms: number | null;
  bathrooms: number | null;
  square_feet: number | null;
  photos: string[];
}

const PROPERTY_TYPES: Record<string, string> = {
  single_family: "HOUSE", condo: "CONDO", townhouse: "TOWNHOUSE", mobile_home: "MANUFACTURED", multi_family: "MEDIUM", other: "HOUSE",
};

export const leadEmail = (slug: string, domain = "skippm.com") => `lead-${slug}@${domain}`;

/** The listing slug from an address like lead-abc123@skippm.com, if it is one. */
export function slugFromLeadAddress(address: string): string | null {
  const m = address.trim().toLowerCase().match(/^(?:.*<)?lead-([a-z0-9_-]{4,40})@[^>]+>?$/);
  return m ? m[1] : null;
}

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;

const esc = (s: string) =>
  s.replace(CONTROL, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

const el = (name: string, value: string | number | null | undefined, attrs = "") =>
  value === null || value === undefined || value === "" ? "" : `<${name}${attrs}>${esc(String(value))}</${name}>`;

export function zillowFeedXml(listings: FeedListing[], opts: { appUrl: string; photoUrl: (path: string) => string; companyName: string }): string {
  const items = listings.map((l) => {
    const unit = l.unit_label && l.unit_label !== "Main" ? l.unit_label : "";
    const baths = Number(l.bathrooms ?? 0);
    const full = Math.floor(baths);
    const half = baths - full >= 0.5 ? 1 : 0;
    const photos = l.photos.slice(0, 30)
      .map((p, i) => `<ListingPhoto source="${esc(opts.photoUrl(p))}">${el("label", i === 0 ? "Main" : "")}</ListingPhoto>`).join("");
    const amenities = l.amenities.length
      ? `<ListingTag type="PROPERTY_AMENITY">${l.amenities.map((a) => el("tag", a)).join("")}</ListingTag>` : "";
    const pets = l.pets_policy ? `<ListingTag type="PET_POLICY">${el("tag", l.pets_policy)}</ListingTag>` : "";
    const terms = [l.lease_terms, l.deposit_cents ? `Deposit $${(l.deposit_cents / 100).toFixed(0)}` : null].filter(Boolean).join(". ");
    return [
      `<Listing id="${esc(l.id)}" type="RENTAL" companyId="skippm" propertyType="${PROPERTY_TYPES[l.property_type] ?? "HOUSE"}">`,
      el("name", l.title),
      el("unit", unit),
      el("street", l.address_line1, ` hide="${l.show_street_address ? "false" : "true"}"`),
      el("city", l.city), el("state", l.state), el("zip", l.postal_code), el("country", "US"),
      el("lastUpdated", l.updated_at.slice(0, 19)),
      el("contactEmail", leadEmail(l.slug)),
      el("previewMessage", l.title),
      el("description", l.description),
      el("terms", terms),
      el("website", `${opts.appUrl}/rent/${l.slug}`),
      photos,
      el("price", Math.round(l.rent_cents / 100)),
      el("pricingFrequency", "MONTHLY"),
      el("numBedrooms", Number(l.bedrooms ?? 0)),
      el("numFullBaths", full),
      el("numHalfBaths", half),
      el("squareFeet", l.square_feet),
      el("dateAvailable", l.available_on),
      amenities, pets,
      "</Listing>",
    ].join("");
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<hotPadsItems version="2.1"><Company id="skippm">${el("name", opts.companyName)}${el("website", opts.appUrl)}</Company>${items.join("\n")}</hotPadsItems>\n`;
}
