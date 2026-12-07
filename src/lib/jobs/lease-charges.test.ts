import { describe, expect, it } from "vitest";
import type { LeaseTerms } from "../leases/charges";
import { rentChargesThrough } from "../leases/charges";
import { planCharges, planLateFee } from "./lease-charges";

const ctx = { entityId: "E", propertyId: "P", unitId: "U", leaseId: "L", tenantId: "T" };
const terms: LeaseTerms = {
  id: "L", startDate: "2026-10-01", endDate: null, rentCents: 150000, rentDueDay: 1, prorateFirstMonth: true,
  lateFeeGraceDays: 5, lateFeeType: "flat", lateFeeAmount: 7500,
};

describe("planCharges", () => {
  it("plans the deposit and each month's rent with stable keys", () => {
    const d = planCharges(ctx, terms, 150000, "2026-12-07");
    expect(d.map((x) => x.idempotencyKey)).toEqual(["deposit:L", "rent:L:2026-10", "rent:L:2026-11", "rent:L:2026-12"]);
  });
  it("plans nothing for a future lease", () => {
    expect(planCharges(ctx, { ...terms, startDate: "2027-01-01" }, 100, "2026-12-07")).toEqual([]);
  });
});

describe("planLateFee", () => {
  const charges = rentChargesThrough(terms, "2026-12-07");
  it("charges the current month's fee when rent is unpaid after grace", () => {
    const fee = planLateFee(ctx, terms, charges, 150000, "2026-12-07");
    expect(fee).toMatchObject({ idempotencyKey: "late:L:2026-12", entryDate: "2026-12-07", sourceType: "late_fee" });
  });
  it("does nothing while the current month is in grace and earlier months are paid", () => {
    // Dec 3: December rent (posted Dec 1) is unpaid but still in its grace period.
    const early = rentChargesThrough(terms, "2026-12-03");
    expect(planLateFee(ctx, terms, early, 150000, "2026-12-03")).toBeNull();
  });
  it("charges last month's fee when last month is also unpaid", () => {
    const early = rentChargesThrough(terms, "2026-12-03");
    expect(planLateFee(ctx, terms, early, 300000, "2026-12-03")).toMatchObject({ idempotencyKey: "late:L:2026-11", entryDate: "2026-11-07" });
  });
  it("skips when paid up", () => {
    expect(planLateFee(ctx, terms, charges, 0, "2026-12-07")).toBeNull();
  });
  it("never back-dates fees older than the lookback window", () => {
    const old = rentChargesThrough({ ...terms, startDate: "2026-01-01" }, "2026-03-31");
    expect(planLateFee(ctx, terms, old.slice(0, 1), 150000, "2026-03-31")).toBeNull();
  });
});
