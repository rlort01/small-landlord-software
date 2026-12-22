import { formatCents } from "./money";

/** The time zone an account has until its owner picks another (workspaces.time_zone). */
export const DEFAULT_TIME_ZONE = "America/New_York";

/** The choices on the Settings page. The database allows the same list. */
export const TIME_ZONES: Record<string, string> = {
  "America/New_York": "Eastern",
  "America/Chicago": "Central",
  "America/Denver": "Mountain",
  "America/Phoenix": "Arizona (no daylight saving)",
  "America/Los_Angeles": "Pacific",
  "America/Anchorage": "Alaska",
  "Pacific/Honolulu": "Hawaii",
};

export const money = (cents: number | null | undefined) => formatCents(cents ?? 0);

export function shortDate(iso: string | null | undefined, timeZone = DEFAULT_TIME_ZONE): string {
  if (!iso) return "—";
  // Timestamps show the day in the account's time zone; plain dates show as written.
  const d = new Date(`${iso.length > 10 ? dayIn(new Date(iso), timeZone) : iso}T00:00:00Z`);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** Date and time of a timestamp, in the account's time zone. */
export function dateTime(iso: string, timeZone = DEFAULT_TIME_ZONE): string {
  return new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone });
}

/**
 * Today's date (YYYY-MM-DD) in the account's time zone, so an evening payment
 * isn't dated tomorrow. The database has the same rule (private.business_today).
 */
export function todayIso(timeZone = DEFAULT_TIME_ZONE, now = new Date()): string {
  return dayIn(now, timeZone);
}

function dayIn(at: Date, timeZone: string): string {
  // en-CA formats dates as YYYY-MM-DD.
  return at.toLocaleDateString("en-CA", { timeZone });
}
