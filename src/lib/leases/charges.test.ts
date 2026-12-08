import { describe, expect, it } from "vitest";
import { type LeaseTerms, lateFeeFor, proratedRent, rentChargesThrough } from "./charges";

const lease = (o: Partial<LeaseTerms> = {}): LeaseTerms => ({
  id: "L1",
  startDate: "2026-01-01",
  endDate: null,
  rentCents: 150000,
  rentDueDay: 1,
  prorateFirstMonth: true,
  lateFeeGraceDays: 5,
  lateFeeType: "flat",
  lateFeeAmount: 7500,
  ...o,
});

describe("proratedRent", () => {
  it("uses actual days in the month", () => {
    expect(proratedRent(150000, "2026-01-17", "2026-01-31")).toBe(72581); // 15/31
    expect(proratedRent(140000, "2026-02-15", "2026-02-28")).toBe(70000); // 14/28
    expect(proratedRent(140000, "2028-02-15", "2028-02-29")).toBe(72414); // leap year 15/29
  });
  it("rejects ranges across months", () => {
    expect(() => proratedRent(100, "2026-01-30", "2026-02-02")).toThrow();
  });
});

describe("rentChargesThrough", () => {
  it("skips months before an imported lease's billing start", () => {
    const c = rentChargesThrough(lease({ startDate: "2025-06-15", billingStartDate: "2026-02-01" }), "2026-03-15");
    expect(c.map((x) => x.period)).toEqual(["2026-02", "2026-03"]);
  });

  it("charges full months through the as-of date", () => {
    const c = rentChargesThrough(lease(), "2026-03-15");
    expect(c.map((x) => [x.period, x.dueDate, x.amountCents])).toEqual([
      ["2026-01", "2026-01-01", 150000],
      ["2026-02", "2026-02-01", 150000],
      ["2026-03", "2026-03-01", 150000],
    ]);
    expect(c[0].idempotencyKey).toBe("rent:L1:2026-01");
  });

  it("prorates a mid-month move-in, due on move-in day", () => {
    const c = rentChargesThrough(lease({ startDate: "2026-01-17" }), "2026-02-01");
    expect(c[0]).toMatchObject({ period: "2026-01", dueDate: "2026-01-17", amountCents: 72581, prorated: true });
    expect(c[1]).toMatchObject({ period: "2026-02", amountCents: 150000, prorated: false });
  });

  it("charges a full first month when proration is off", () => {
    const c = rentChargesThrough(lease({ startDate: "2026-01-17", prorateFirstMonth: false }), "2026-01-31");
    expect(c[0].amountCents).toBe(150000);
  });

  it("prorates the final month and stops at lease end", () => {
    const c = rentChargesThrough(lease({ endDate: "2026-03-10" }), "2026-12-31");
    expect(c.map((x) => x.period)).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(c[2]).toMatchObject({ amountCents: 48387, prorated: true }); // 10/31
  });

  it("respects a later due day and does not charge before it", () => {
    const c = rentChargesThrough(lease({ rentDueDay: 5 }), "2026-02-04");
    expect(c.map((x) => x.dueDate)).toEqual(["2026-01-05"]);
  });

  it("crosses year boundaries", () => {
    const c = rentChargesThrough(lease({ startDate: "2026-11-01" }), "2027-01-01");
    expect(c.map((x) => x.period)).toEqual(["2026-11", "2026-12", "2027-01"]);
  });

  it("returns nothing before the lease starts", () => {
    expect(rentChargesThrough(lease({ startDate: "2027-01-01" }), "2026-12-31")).toEqual([]);
  });
});

describe("lateFeeFor", () => {
  const charge = { period: "2026-01", dueDate: "2026-01-01" };
  it("applies after the grace period when a balance remains", () => {
    expect(lateFeeFor(lease(), charge, 50000, "2026-01-06")).toBeNull();
    expect(lateFeeFor(lease(), charge, 50000, "2026-01-07")).toEqual({
      period: "2026-01",
      assessDate: "2026-01-07",
      amountCents: 7500,
      idempotencyKey: "late:L1:2026-01",
    });
  });
  it("does nothing when paid or disabled", () => {
    expect(lateFeeFor(lease(), charge, 0, "2026-02-01")).toBeNull();
    expect(lateFeeFor(lease({ lateFeeType: "none" }), charge, 100, "2026-02-01")).toBeNull();
  });
  it("supports percent of rent in basis points", () => {
    expect(lateFeeFor(lease({ lateFeeType: "percent", lateFeeAmount: 500 }), charge, 100, "2026-02-01")?.amountCents).toBe(7500);
  });
});
