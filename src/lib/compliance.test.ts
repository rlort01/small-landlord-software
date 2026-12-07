import { describe, expect, it } from "vitest";
import { checkLease, depositReturnDeadline, daysUntil, type StateRule } from "./compliance";

const rule = (rule_key: StateRule["rule_key"], value: number | null, summary = "s"): StateRule =>
  ({ state: "NY", city: null, rule_key, value, summary, citation: "cite", last_reviewed: null });
const NY = [rule("deposit_max_months", 1), rule("deposit_return_days", 14), rule("late_fee_min_days_late", 5),
  rule("late_fee_max_pct", 5), rule("late_fee_max_cents", 5000), rule("deposit_separate_account", 1, "separate")];
const base = { rentCents: 200000, depositCents: 200000, lateFeeType: "flat" as const, lateFeeAmount: 5000, graceDays: 5 };

describe("checkLease", () => {
  it("passes a lease inside the limits, with reminders only", () => {
    const issues = checkLease(base, NY);
    expect(issues.filter((i) => i.level === "guard")).toEqual([]);
    expect(issues.map((i) => i.ruleKey)).toEqual(["deposit_separate_account"]);
  });
  it("flags a deposit over the cap", () => {
    expect(checkLease({ ...base, depositCents: 200001 }, NY)[0].ruleKey).toBe("deposit_max_months");
  });
  it("uses the lower of the dollar and percent caps", () => {
    // 5% of $800 is $40, below the $50 cap.
    const issues = checkLease({ ...base, rentCents: 80000, depositCents: 0, lateFeeAmount: 4500 }, NY);
    expect(issues[0]).toMatchObject({ ruleKey: "late_fee_max_pct", level: "guard" });
    expect(checkLease({ ...base, lateFeeAmount: 7500 }, NY)[0].ruleKey).toBe("late_fee_max_cents");
  });
  it("checks percent late fees and the grace period", () => {
    const issues = checkLease({ ...base, depositCents: 0, lateFeeType: "percent", lateFeeAmount: 1000, graceDays: 2 }, NY);
    expect(issues.map((i) => i.ruleKey).sort()).toEqual(["late_fee_max_cents", "late_fee_min_days_late"]);
  });
  it("has nothing to say without rules", () => {
    expect(checkLease({ ...base, depositCents: 9_999_999 }, [])).toEqual([]);
  });
});

describe("deadlines", () => {
  it("adds the state's return days to the move-out date", () => {
    expect(depositReturnDeadline("2026-12-31", NY)).toBe("2027-01-14");
    expect(depositReturnDeadline("2026-12-31", [])).toBeNull();
    expect(daysUntil("2027-01-14", "2026-12-31")).toBe(14);
  });
});
