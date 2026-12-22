import { currentDueDate } from "./jobs/notifications";
import { addDays, type IsoDate } from "./dates";
import { formatCents } from "./money";
import type { PaymentMethod } from "./payments";

/** Autopay stops after this many failed charges in a row. */
export const MAX_FAILURES = 2;

/** If the daily job misses the due date, it still charges for this many days after it. */
const CATCH_UP_DAYS = 5;

/** What the tenant agrees to. The exact text is saved with their enrollment. */
export function consentText(args: { owner: string; method: PaymentMethod; maxCents: number }): string {
  return `I authorize ${args.owner} to charge my ${args.method === "ach" ? "bank account" : "card"} on each rent due date for my full balance on that day, `
    + `including rent, other charges and late fees, plus any processing fee shown when I pay online. The amount can change from month to month, `
    + `but one charge will never be more than ${formatCents(args.maxCents)}. I'll be told the amount about 3 days ahead. `
    + `This continues until I turn autopay off in my portal, which I can do any time before the due date.`;
}

/** The rent due date autopay should charge for today, or null when there's nothing to do. */
export function autopayDueDate(today: IsoDate, dueDay: number, enrolledOn: IsoDate): IsoDate | null {
  const due = currentDueDate(today, dueDay);
  // Signing up after the due date starts autopay with the next one.
  return today <= addDays(due, CATCH_UP_DAYS) && enrolledOn <= due ? due : null;
}
