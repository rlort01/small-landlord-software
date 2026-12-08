/** Pure helpers for address lookups, kept apart from network code so they can be unit-tested. */

export interface Address {
  line1: string;
  line2?: string;
  city: string;
  state: string;
  postalCode: string;
}

const KEEP_UPPER = new Set(["NE", "NW", "SE", "SW", "PO", "US"]);

/** "4600 SILVER HILL RD" → "4600 Silver Hill Rd". Keeps compass points and ordinals readable. */
export function titleCase(s: string): string {
  return s.toLowerCase().split(/(\s+|-)/).map((w) => {
    if (KEEP_UPPER.has(w.toUpperCase())) return w.toUpperCase();
    if (/^\d+(st|nd|rd|th)$/.test(w)) return w;
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join("");
}

/** Parses the Census geocoder's matchedAddress: "4600 SILVER HILL RD, WASHINGTON, DC, 20233". */
export function parseCensusMatch(matched: string): Address | null {
  const parts = matched.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 4) return null;
  const postalCode = parts.pop()!;
  const state = parts.pop()!.toUpperCase();
  const city = parts.pop()!;
  const line1 = parts.join(", ");
  if (!/^\d{5}(-\d{4})?$/.test(postalCode) || !/^[A-Z]{2}$/.test(state)) return null;
  return { line1: titleCase(line1), city: titleCase(city), state, postalCode };
}

interface GoogleComponent { longText?: string; shortText?: string; types?: string[] }

/** Builds an address from Google Places (New) addressComponents. */
export function fromGoogleComponents(components: GoogleComponent[]): Address | null {
  const get = (type: string, short = false) => {
    const c = components.find((x) => x.types?.includes(type));
    return (short ? c?.shortText : c?.longText) ?? "";
  };
  const line1 = [get("street_number"), get("route", true) || get("route")].filter(Boolean).join(" ");
  const city = get("locality") || get("sublocality_level_1") || get("postal_town") || get("administrative_area_level_3");
  const state = get("administrative_area_level_1", true).toUpperCase();
  const zip = get("postal_code");
  const suffix = get("postal_code_suffix");
  const sub = get("subpremise");
  if (!line1 || !city || !state || !zip) return null;
  return {
    line1,
    line2: sub ? (/^\d/.test(sub) ? `Unit ${sub}` : sub) : undefined,
    city,
    state,
    postalCode: suffix ? `${zip}-${suffix}` : zip,
  };
}

/** True when two addresses are the same once case, punctuation and ZIP+4 are ignored. */
export function sameAddress(a: Address, b: Address): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  return norm(a.line1) === norm(b.line1) && norm(a.city) === norm(b.city)
    && a.state.toUpperCase() === b.state.toUpperCase() && a.postalCode.slice(0, 5) === b.postalCode.slice(0, 5);
}
