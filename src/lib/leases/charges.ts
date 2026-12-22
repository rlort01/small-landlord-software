import { type Cents, mulRound } from "../money";
import { type IsoDate, daysInMonth, makeDate, endOfMonth, nextMonth, parseIsoDate, addDays } from "../dates";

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
  /** Rent changes over the life of the lease, in any order. */
  rentChanges?: RentChange[];
  /** Pet rent, parking and other amounts billed with each month's rent. */
  recurring?: RecurringTerm[];
  /** The most unpaid late fees may add up to, or null for no cap. */
  lateFeeCapCents?: Cents | null;
}

export interface RentChange {
  /** First day of the month the new rent starts. */
  effectiveMonth: IsoDate;
  oldRentCents: Cents;
  newRentCents: Cents;
}

export interface RecurringTerm {
  id: string;
  description: string;
  amountCents: Cents;
  /** Billed with every rent due date from startDate through endDate. */
  startDate: IsoDate;
  endDate: IsoDate | null;
}

/** The last day a lease bills for, or null while it's open-ended. */
export function lastBilledDay(lease: {
  status: string;
  endDate: IsoDate | null;
  moveOutDate: IsoDate | null;
  afterEnd: "month_to_month" | "stop";
  prorateLastMonth: boolean;
}): IsoDate | null {
  const continues = lease.afterEnd === "month_to_month";
  if (lease.status !== "ended") return continues ? null : lease.endDate;
  const left = lease.moveOutDate ?? lease.endDate;
  // Without proration the tenant owes the whole month they moved out in.
  const through = left && !lease.prorateLastMonth ? endOfMonth(left) : left;
  if (continues || !lease.endDate || !through) return through;
  return through < lease.endDate ? through : lease.endDate;
}

/** The monthly rent in effect for a month (YYYY-MM). */
export function rentForPeriod(lease: Pick<LeaseTerms, "rentCents" | "rentChanges">, period: string): Cents {
  const changes = [...(lease.rentChanges ?? [])].sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth));
  if (!changes.length) return lease.rentCents;
  const started = changes.filter((c) => c.effectiveMonth.slice(0, 7) <= period);
  return started.length ? started[started.length - 1].newRentCents : changes[0].oldRentCents;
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
    const period = monthStart.slice(0, 7);
    const rent = rentForPeriod(lease, period);
    const amount = prorate ? proratedRent(rent, occupiedFrom, occupiedTo) : rent;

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

export interface RecurringCharge {
  period: string;
  dueDate: IsoDate;
  amountCents: Cents;
  description: string;
  idempotencyKey: string;
}

/** Monthly extras due on or before asOf. Each is billed in full on the rent due date. */
export function recurringChargesThrough(lease: LeaseTerms, asOf: IsoDate): RecurringCharge[] {
  const rent = rentChargesThrough(lease, asOf);
  return (lease.recurring ?? []).flatMap((r) =>
    rent
      .filter((c) => c.dueDate >= r.startDate && (!r.endDate || c.dueDate <= r.endDate))
      .map((c) => ({
        period: c.period,
        dueDate: c.dueDate,
        amountCents: r.amountCents,
        description: r.description,
        idempotencyKey: `recurring:${r.id}:${c.period}`,
      })));
}

export interface LedgerLine {
  source_type: string;
  charge_cents: number;
  payment_cents: number;
  /** Set on a reversal; the entry it undoes has is_reversed. Both are ignored. */
  reverses_source_type?: string | null;
  is_reversed?: boolean;
}

/**
 * What a tenant owes, split into late fees and everything else, from ledger
 * lines in date order. Payments cover rent and other charges before late fees,
 * so an unpaid late fee alone never leads to another one.
 */
export function splitOwed(lines: LedgerLine[]): { owedCents: Cents; lateFeesCents: Cents } {
  let owed = 0;
  let fees = 0;
  let credit = 0;
  for (const l of lines) {
    if (l.is_reversed || l.reverses_source_type) continue;
    let charge = Number(l.charge_cents);
    const fromCredit = Math.min(credit, charge);
    credit -= fromCredit;
    charge -= fromCredit;
    if (l.source_type === "late_fee") fees += charge;
    else owed += charge;

    let paid = Number(l.payment_cents);
    const toOwed = Math.min(owed, paid);
    owed -= toOwed;
    paid -= toOwed;
    const toFees = Math.min(fees, paid);
    fees -= toFees;
    credit += paid - toFees;
  }
  return { owedCents: owed - credit, lateFeesCents: fees };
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
 * With a cap, the fee is reduced so unpaid late fees never add up to more.
 * Many states cap late fees; the caller should validate lease terms against
 * the property's state when the lease is created.
 */
export function lateFeeFor(
  lease: LeaseTerms,
  charge: Pick<RentCharge, "period" | "dueDate">,
  balanceDueCents: Cents,
  asOf: IsoDate,
  unpaidLateFeesCents: Cents = 0,
): LateFee | null {
  if (lease.lateFeeType === "none" || lease.lateFeeAmount <= 0) return null;
  if (balanceDueCents <= 0) return null;
  const assessDate = addDays(charge.dueDate, lease.lateFeeGraceDays + 1);
  if (parseIsoDate(asOf) < parseIsoDate(assessDate)) return null;
  const full = lease.lateFeeType === "flat"
    ? lease.lateFeeAmount
    : mulRound(rentForPeriod(lease, charge.period), lease.lateFeeAmount, 10_000);
  const amount = lease.lateFeeCapCents ? Math.min(full, lease.lateFeeCapCents - unpaidLateFeesCents) : full;
  if (amount <= 0) return null;
  return {
    period: charge.period,
    assessDate,
    amountCents: amount,
    idempotencyKey: `late:${lease.id}:${charge.period}`,
  };
}
