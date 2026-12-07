/**
 * State rules as data. The rules table is reviewed by an attorney before a
 * state launches; this module only compares a lease against it. It flags
 * common rules and never decides what is legal.
 */
import { addDays, type IsoDate } from "./dates";

export type RuleKey =
  | "deposit_max_months" | "deposit_return_days" | "deposit_interest" | "deposit_separate_account"
  | "late_fee_min_days_late" | "late_fee_max_pct" | "late_fee_max_cents";

export interface StateRule {
  state: string;
  city: string | null;
  rule_key: RuleKey;
  value: number | null;
  summary: string;
  citation: string | null;
  last_reviewed: string | null;
}

export interface LeaseTermsForCheck {
  rentCents: number;
  depositCents: number;
  lateFeeType: "none" | "flat" | "percent";
  /** Cents when flat; basis points when percent. */
  lateFeeAmount: number;
  graceDays: number;
}

export interface ComplianceIssue {
  ruleKey: RuleKey;
  /** guard = the lease breaks a numeric limit; remind = something the owner must do. */
  level: "guard" | "remind";
  message: string;
  citation: string | null;
}

export const RULE_LABELS: Record<RuleKey, string> = {
  deposit_max_months: "Deposit limit",
  deposit_return_days: "Deposit return deadline",
  deposit_interest: "Deposit interest",
  deposit_separate_account: "Separate deposit account",
  late_fee_min_days_late: "Late fee waiting period",
  late_fee_max_pct: "Late fee cap (percent)",
  late_fee_max_cents: "Late fee cap (dollars)",
};

const dollars = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/** The late fee in cents for one missed month of rent. */
export function lateFeeCents(t: LeaseTermsForCheck): number {
  if (t.lateFeeType === "none") return 0;
  if (t.lateFeeType === "flat") return t.lateFeeAmount;
  return Math.round((t.rentCents * t.lateFeeAmount) / 10000);
}

export function checkLease(terms: LeaseTermsForCheck, rules: StateRule[]): ComplianceIssue[] {
  const issues: ComplianceIssue[] = [];
  const rule = (k: RuleKey) => rules.find((r) => r.rule_key === k && !r.city);
  const fee = lateFeeCents(terms);

  const maxMonths = rule("deposit_max_months");
  if (maxMonths?.value != null && terms.depositCents > Math.round(terms.rentCents * maxMonths.value)) {
    issues.push({
      ruleKey: "deposit_max_months", level: "guard", citation: maxMonths.citation,
      message: `Deposit of ${dollars(terms.depositCents)} is more than ${maxMonths.value} month${maxMonths.value === 1 ? "" : "s"}' rent (${dollars(Math.round(terms.rentCents * maxMonths.value))}). ${maxMonths.summary}`,
    });
  }

  if (fee > 0) {
    const pct = rule("late_fee_max_pct");
    const cap = rule("late_fee_max_cents");
    const limits: number[] = [];
    if (pct?.value != null) limits.push(Math.floor((terms.rentCents * pct.value) / 100));
    if (cap?.value != null) limits.push(cap.value);
    if (limits.length && fee > Math.min(...limits)) {
      const r = (cap ?? pct)!;
      issues.push({
        ruleKey: cap && cap.value != null && cap.value === Math.min(...limits) ? "late_fee_max_cents" : "late_fee_max_pct",
        level: "guard", citation: r.citation,
        message: `Late fee of ${dollars(fee)} is above the cap of ${dollars(Math.min(...limits))} for this rent. ${r.summary}`,
      });
    }
    const wait = rule("late_fee_min_days_late");
    if (wait?.value != null && terms.graceDays < wait.value) {
      issues.push({
        ruleKey: "late_fee_min_days_late", level: "guard", citation: wait.citation,
        message: `Grace period of ${terms.graceDays} days is shorter than the ${wait.value} days required. ${wait.summary}`,
      });
    }
  }

  if (terms.depositCents > 0) {
    for (const k of ["deposit_separate_account", "deposit_interest"] as const) {
      const r = rule(k);
      if (r) issues.push({ ruleKey: k, level: "remind", citation: r.citation, message: r.summary });
    }
  }
  return issues;
}

/** Last day to return the deposit (or send the itemized statement), if the state sets one. */
export function depositReturnDeadline(moveOut: IsoDate, rules: StateRule[]): IsoDate | null {
  const r = rules.find((x) => x.rule_key === "deposit_return_days" && !x.city);
  return r?.value != null ? addDays(moveOut, r.value) : null;
}

/** Whole days from today until a date (negative when past). */
export function daysUntil(target: IsoDate, today: IsoDate): number {
  return Math.round((Date.parse(`${target}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}
