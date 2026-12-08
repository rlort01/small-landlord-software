/** Fixed-rate mortgage math. All amounts are integer cents; dates are ISO (YYYY-MM-DD). */
import type { IsoDate } from "./dates";

export interface LoanTerms {
  principalCents: number;
  annualRate: number; // percent, e.g. 6.125
  termMonths: number;
  firstPaymentDate: IsoDate;
  /** Principal + interest. Computed from the terms when not given. */
  paymentCents?: number | null;
}

export interface ScheduleRow {
  number: number;
  date: IsoDate;
  paymentCents: number;
  principalCents: number;
  interestCents: number;
  balanceCents: number; // after this payment
}

/** The standard level monthly payment (principal + interest), rounded up to the cent. */
export function monthlyPayment(principalCents: number, annualRate: number, termMonths: number): number {
  if (principalCents <= 0 || termMonths <= 0) return 0;
  const r = annualRate / 100 / 12;
  if (r === 0) return Math.ceil(principalCents / termMonths);
  const p = (principalCents * r) / (1 - Math.pow(1 + r, -termMonths));
  return Math.ceil(p - 1e-9);
}

/** Adds whole months to a date, keeping the day where possible (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(d: IsoDate, months: number): IsoDate {
  const [y, m, day] = d.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${String(ny).padStart(4, "0")}-${String(nm).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

/** Full amortization schedule. Interest is rounded to the cent each month; the last payment clears the balance. */
export function amortize(t: LoanTerms): ScheduleRow[] {
  const r = t.annualRate / 100 / 12;
  const pay = t.paymentCents && t.paymentCents > 0 ? t.paymentCents : monthlyPayment(t.principalCents, t.annualRate, t.termMonths);
  const rows: ScheduleRow[] = [];
  let balance = t.principalCents;
  for (let n = 1; n <= t.termMonths && balance > 0; n++) {
    const interest = Math.round(balance * r);
    let principal = pay - interest;
    if (principal <= 0 && n < t.termMonths) principal = 0; // payment doesn't cover interest (negative amortization not modelled)
    if (principal > balance || n === t.termMonths) principal = balance;
    balance -= principal;
    rows.push({ number: n, date: addMonths(t.firstPaymentDate, n - 1), paymentCents: principal + interest, principalCents: principal, interestCents: interest, balanceCents: balance });
  }
  return rows;
}

/** Where the loan stands on a date if every scheduled payment through that date was made. */
export function loanStatus(t: LoanTerms, today: IsoDate) {
  const rows = amortize(t);
  const paid = rows.filter((r) => r.date <= today);
  const next = rows.find((r) => r.date > today) ?? null;
  const year = today.slice(0, 4);
  const thisYear = rows.filter((r) => r.date.startsWith(year));
  return {
    paymentCents: rows[0]?.paymentCents ?? 0,
    balanceCents: paid.length ? paid[paid.length - 1].balanceCents : t.principalCents,
    paymentsMade: paid.length,
    next,
    payoffDate: rows.length ? rows[rows.length - 1].date : null,
    totalInterestCents: rows.reduce((s, r) => s + r.interestCents, 0),
    interestThisYearCents: thisYear.reduce((s, r) => s + r.interestCents, 0),
  };
}
