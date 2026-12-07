import { formatCents } from "./money";

export const money = (cents: number | null | undefined) => formatCents(cents ?? 0);

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** Today's date (YYYY-MM-DD). Uses the owner's time zone once accounts store one; UTC for now. */
export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
