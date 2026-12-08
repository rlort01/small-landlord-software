/** Listings, leads and showings: shared helpers (no server-only code). */

export const LEAD_STATUS_LABEL: Record<string, string> = {
  new: "New", contacted: "Contacted", showing: "Showing", applied: "Applied", not_a_fit: "Not a fit", closed: "Closed",
};
export const SHOWING_STATUS_LABEL: Record<string, string> = {
  none: "—", booked: "Booked", canceled: "Canceled", attended: "Attended", no_show: "No-show",
};

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const MAX_PHOTOS = 30;

export function listingPhotoPath(workspaceId: string, listingId: string, fileName: string, random: string): string {
  const ext = (fileName.split(".").pop() ?? "jpg").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "jpg";
  return `${workspaceId}/${listingId}/${random}.${ext}`;
}

export function listingPhotoUrl(path: string): string {
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/listing-photos/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/** One item per non-empty line (or comma for amenities), trimmed, de-duplicated, capped. */
export function splitList(raw: string | null, opts: { max: number; maxLength: number; commas?: boolean }): string[] {
  if (!raw) return [];
  const parts = raw.split(opts.commas ? /[\n,]/ : /\n/).map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean);
  const out: string[] = [];
  for (const p of parts) {
    const v = p.slice(0, opts.maxLength);
    if (!out.some((o) => o.toLowerCase() === v.toLowerCase())) out.push(v);
    if (out.length >= opts.max) break;
  }
  return out;
}

/** A rough time zone for a US state, used for showing times. */
export function stateTimeZone(state: string | null | undefined): string {
  const s = (state ?? "").toUpperCase();
  if (["CA", "OR", "WA", "NV"].includes(s)) return "America/Los_Angeles";
  if (s === "AZ") return "America/Phoenix";
  if (["MT", "ID", "WY", "UT", "CO", "NM"].includes(s)) return "America/Denver";
  if (["ND", "SD", "NE", "KS", "OK", "TX", "MN", "IA", "MO", "AR", "LA", "WI", "IL", "MS", "AL", "TN"].includes(s)) return "America/Chicago";
  if (s === "AK") return "America/Anchorage";
  if (s === "HI") return "Pacific/Honolulu";
  return "America/New_York";
}

/** The UTC offset (minutes east of UTC) of a time zone at an instant. */
function offsetMinutes(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** Converts a wall-clock "YYYY-MM-DDTHH:MM" in a time zone to a UTC ISO string. */
export function localToUtc(local: string, timeZone: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) throw new Error("Invalid date and time");
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let t = guess - offsetMinutes(timeZone, new Date(guess)) * 60000;
  t = guess - offsetMinutes(timeZone, new Date(t)) * 60000; // second pass settles DST edges
  return new Date(t).toISOString();
}

export function showingTime(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
}

export interface PublicListing {
  id: string; title: string; description: string | null; rent_cents: number; deposit_cents: number | null;
  available_on: string | null; lease_terms: string | null; pets_policy: string | null; amenities: string[];
  questions: string[]; workspace_id: string; owner_name: string; property_name: string; street: string | null;
  city: string; state: string; postal_code: string; unit_label: string; bedrooms: number | null; bathrooms: number | null;
  square_feet: number | null; apply_token: string | null; photos: string[]; slots: { id: string; starts_at: string; minutes: number }[];
}

/** Plain-text listing copy for pasting into Facebook Marketplace, Craigslist and similar sites. */
export function listingShareText(l: Pick<PublicListing, "title" | "rent_cents" | "bedrooms" | "bathrooms" | "city" | "state" | "available_on" | "description">, url: string, money: (c: number) => string): string {
  const facts = [
    `${money(l.rent_cents)}/month`,
    l.bedrooms != null ? `${l.bedrooms} bd` : null,
    l.bathrooms != null ? `${l.bathrooms} ba` : null,
    `${l.city}, ${l.state}`,
    l.available_on ? `available ${l.available_on}` : null,
  ].filter(Boolean).join(" · ");
  return `${l.title}\n${facts}\n\n${(l.description ?? "").trim()}\n\nPhotos, showing times and the application: ${url}`.trim();
}

/** Whether an instant is in the future (kept out of components so render stays pure). */
export function isFuture(iso: string): boolean {
  return Date.parse(iso) > Date.now();
}

/** ISO timestamp a number of days from now. */
export function daysFromNow(days: number): string {
  return new Date(Date.now() + days * 864e5).toISOString();
}
