/** Calendar dates as ISO strings (YYYY-MM-DD), computed in UTC to avoid DST drift. */
export type IsoDate = string;

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function parseIsoDate(d: IsoDate): Date {
  if (!ISO.test(d)) throw new Error(`Invalid date: ${d}`);
  const date = new Date(`${d}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || toIsoDate(date) !== d) throw new Error(`Invalid date: ${d}`);
  return date;
}

/** Whether a string is a real calendar date (2026-02-30 is not). */
export function isIsoDate(v: unknown): v is IsoDate {
  if (typeof v !== "string" || !ISO.test(v)) return false;
  const date = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && toIsoDate(date) === v;
}

export function toIsoDate(d: Date): IsoDate {
  return d.toISOString().slice(0, 10);
}

export function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

export function addDays(d: IsoDate, days: number): IsoDate {
  const date = parseIsoDate(d);
  date.setUTCDate(date.getUTCDate() + days);
  return toIsoDate(date);
}

/** Returns YYYY-MM for a date. */
export function monthKey(d: IsoDate): string {
  return d.slice(0, 7);
}

export function makeDate(year: number, month1: number, day: number): IsoDate {
  return toIsoDate(new Date(Date.UTC(year, month1 - 1, day)));
}

export function nextMonth(year: number, month1: number): [number, number] {
  return month1 === 12 ? [year + 1, 1] : [year, month1 + 1];
}

/** The last day of a date's month. */
export function endOfMonth(d: IsoDate): IsoDate {
  const [y, m] = d.split("-").map(Number);
  return makeDate(y, m, daysInMonth(y, m));
}

/** The first day of the month after a date. */
export function startOfNextMonth(d: IsoDate): IsoDate {
  const [y, m] = d.split("-").map(Number);
  return makeDate(...nextMonth(y, m), 1);
}
