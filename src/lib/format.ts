import { formatCents } from "./money";

/** One time zone for every account until accounts can choose their own. */
export const BUSINESS_TIME_ZONE = "America/New_York";

export const money = (cents: number | null | undefined) => formatCents(cents ?? 0);

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  // Timestamps show the day in the business time zone; plain dates show as written.
  const d = new Date(`${iso.length > 10 ? dayIn(new Date(iso)) : iso}T00:00:00Z`);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** Date and time of a timestamp, in the business time zone. */
export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: BUSINESS_TIME_ZONE });
}

/**
 * Today's date (YYYY-MM-DD) in the business time zone, so an evening payment isn't
 * dated tomorrow. The database uses the same zone (private.business_today).
 */
export function todayIso(now = new Date()): string {
  return dayIn(now);
}

function dayIn(at: Date): string {
  // en-CA formats dates as YYYY-MM-DD.
  return at.toLocaleDateString("en-CA", { timeZone: BUSINESS_TIME_ZONE });
}
