import { type Cents, mulRound } from "../money";
import { type IsoDate, daysInMonth, makeDate, nextMonth, parseIsoDate, addDays } from "../dates";

export interface LeaseTerms {
  id: string;
  startDate: IsoDate;
  /** Null for month-to-month. */
  endDate: IsoDate | null;
  rentCents: Cents;
  /** Day of month rent is due, 1 to 28. */
  rentDueDay: number;
  prorateFirstMonth: boolean;
  lateFeeGraceDays: number;
  lateFeeType: "none" | "flat" | "percent";
  /** Cents when flat; basis points (500 = 5%) when percent. */
  lateFeeAmount: number;
  /**
   * For leases imported from another tool: the first month SkipPM bills.
   * Earlier months were handled elsewhere and are never charged here.
   */
  billingStartDate?: IsoDate | null;
}

export interface RentCharge {
  /** YYYY-MM the charge covers. */
  period: string;
  dueDate: IsoDate;
  amountCents: Cents;
  prorated: boolean;
  idempotencyKey: string;
}

/**
 * Rent for a month the tenant occupies only part of, by actual days in that
 * month. occupiedFrom/occupiedTo are inclusive and within the same month.
 */
export function proratedRent(rentCents: Cents, occupiedFrom: IsoDate, occupiedTo: IsoDate): Cents {
  const from = parseIsoDate(occupiedFrom);
  const to = parseIsoDate(occupiedTo);
  if (from.getUTCFullYear() !== to.getUTCFullYear() || from.getUTCMonth() !== to.getUTCMonth()) {
    throw new Error("Proration range must fall within one month");
  }
  if (to < from) throw new Error("Proration range is reversed");
  const days = to.getUTCDate() - from.getUTCDate() + 1;
  const dim = daysInMonth(from.getUTCFullYear(), from.getUTCMonth() + 1);
  return mulRound(rentCents, days, dim);
}

/**
 * Every rent charge for the lease whose due date is on or before asOf.
 * Charges carry an idempotency key so the posting job can run any number of
 * times without double-charging.
 */
export function rentChargesThrough(lease: LeaseTerms, asOf: IsoDate): RentCharge[] {
  if (lease.rentDueDay < 1 || lease.rentDueDay > 28) throw new Error("rentDueDay must be 1 to 28");
  const start = parseIsoDate(lease.startDate);
  const end = lease.endDate ? parseIsoDate(lease.endDate) : null;
  const limit = parseIsoDate(asOf);
  const charges: RentCharge[] = [];

  let year = start.getUTCFullYear();
  let month = start.getUTCMonth() + 1;

  for (;;) {
    const monthStart = makeDate(year, month, 1);
    const monthEnd = makeDate(year, month, daysInMonth(year, month));
    if (end && parseIsoDate(monthStart) > end) break;

    const occupiedFrom = parseIsoDate(monthStart) < start ? lease.startDate : monthStart;
    const occupiedTo = end && end < parseIsoDate(monthEnd) ? lease.endDate! : monthEnd;
    const isPartial = occupiedFrom !== monthStart || occupiedTo !== monthEnd;
    const isFirst = occupiedFrom === lease.startDate && isPartial;

    // A partial first month is due on move-in; otherwise on the due day.
    const scheduledDue = makeDate(year, month, lease.rentDueDay);
    const dueDate = isFirst && occupiedFrom > scheduledDue ? occupiedFrom : scheduledDue;
    if (parseIsoDate(dueDate) > limit) break;

    const prorate = isPartial && (!isFirst || lease.prorateFirstMonth);
    const amount = prorate ? proratedRent(lease.rentCents, occupiedFrom, occupiedTo) : lease.rentCents;
    const period = monthStart.slice(0, 7);

    const billed = !lease.billingStartDate || period >= lease.billingStartDate.slice(0, 7);
    if (amount > 0 && billed) {
      charges.push({
        period,
        dueDate,
        amountCents: amount,
        prorated: prorate,
        idempotencyKey: `rent:${lease.id}:${period}`,
      });
    }
    [year, month] = nextMonth(year, month);
  }
  return charges;
}

export interface LateFee {
  period: string;
  assessDate: IsoDate;
  amountCents: Cents;
  idempotencyKey: string;
}

/**
 * The late fee for a period, if any. A fee applies when an unpaid balance
 * remains after the grace period. Percent fees are charged on monthly rent.
 * Many states cap late fees; the caller should validate lease terms against
 * the property's state when the lease is created.
 */
export function lateFeeFor(
  lease: LeaseTerms,
  charge: Pick<RentCharge, "period" | "dueDate">,
  balanceDueCents: Cents,
  asOf: IsoDate,
): LateFee | null {
  if (lease.lateFeeType === "none" || lease.lateFeeAmount <= 0) return null;
  if (balanceDueCents <= 0) return null;
  const assessDate = addDays(charge.dueDate, lease.lateFeeGraceDays + 1);
  if (parseIsoDate(asOf) < parseIsoDate(assessDate)) return null;
  const amount =
    lease.lateFeeType === "flat" ? lease.lateFeeAmount : mulRound(lease.rentCents, lease.lateFeeAmount, 10_000);
  return {
    period: charge.period,
    assessDate,
    amountCents: amount,
    idempotencyKey: `late:${lease.id}:${charge.period}`,
  };
}
