import { describe, expect, it } from "vitest";
import { type LeaseTerms, lastBilledDay, lateFeeFor, proratedRent, recurringChargesThrough, rentChargesThrough, rentForPeriod, splitOwed } from "./charges";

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

describe("lastBilledDay", () => {
  const l = { status: "active", endDate: "2026-12-31", moveOutDate: null, afterEnd: "month_to_month" as const, prorateLastMonth: true };
  it("keeps billing past the end date unless the lease says to stop", () => {
    expect(lastBilledDay(l)).toBeNull();
    expect(lastBilledDay({ ...l, afterEnd: "stop" })).toBe("2026-12-31");
  });
  it("ends at move-out, or that month's end without proration", () => {
    const ended = { ...l, status: "ended", moveOutDate: "2026-11-15" };
    expect(lastBilledDay(ended)).toBe("2026-11-15");
    expect(lastBilledDay({ ...ended, prorateLastMonth: false })).toBe("2026-11-30");
  });
  it("bills a holdover through its move-out", () => {
    const late = { ...l, status: "ended", moveOutDate: "2027-02-10" };
    expect(lastBilledDay(late)).toBe("2027-02-10");
    expect(lastBilledDay({ ...late, afterEnd: "stop" })).toBe("2026-12-31");
  });
});

describe("rent changes", () => {
  const changed = lease({ rentCents: 160000, rentChanges: [
    { effectiveMonth: "2026-06-01", oldRentCents: 155000, newRentCents: 160000 },
    { effectiveMonth: "2026-03-01", oldRentCents: 150000, newRentCents: 155000 },
  ] });
  it("uses the rent that was in effect each month", () => {
    expect(["2026-01", "2026-03", "2026-05", "2026-06", "2027-01"].map((p) => rentForPeriod(changed, p))).toEqual([150000, 155000, 155000, 160000, 160000]);
  });
  it("bills each month at its own rent", () => {
    expect(rentChargesThrough(changed, "2026-03-15").map((c) => c.amountCents)).toEqual([150000, 150000, 155000]);
  });
});

describe("recurringChargesThrough", () => {
  it("bills with each rent due date between its start and end", () => {
    const l = lease({ recurring: [{ id: "R", description: "Pet rent", amountCents: 3500, startDate: "2026-02-01", endDate: "2026-03-20" }] });
    expect(recurringChargesThrough(l, "2026-06-15").map((c) => [c.idempotencyKey, c.dueDate, c.amountCents])).toEqual([
      ["recurring:R:2026-02", "2026-02-01", 3500], ["recurring:R:2026-03", "2026-03-01", 3500],
    ]);
  });
});

describe("splitOwed", () => {
  const charge = (source_type: string, charge_cents: number) => ({ source_type, charge_cents, payment_cents: 0 });
  const paid = (payment_cents: number) => ({ source_type: "payment", charge_cents: 0, payment_cents });
  it("puts payments toward rent before late fees", () => {
    expect(splitOwed([charge("rent_charge", 1000), charge("late_fee", 50), paid(1000)])).toEqual({ owedCents: 0, lateFeesCents: 50 });
  });
  it("uses a credit for the next charge and reports what's left of it", () => {
    expect(splitOwed([paid(1200), charge("rent_charge", 1000)])).toEqual({ owedCents: -200, lateFeesCents: 0 });
  });
  it("ignores undone entries and their reversals", () => {
    expect(splitOwed([
      charge("rent_charge", 1000), { ...charge("late_fee", 50), is_reversed: true },
      { source_type: "reversal", charge_cents: 0, payment_cents: 50, reverses_source_type: "late_fee" },
    ])).toEqual({ owedCents: 1000, lateFeesCents: 0 });
  });
});

describe("late fee cap", () => {
  const charge = rentChargesThrough(lease(), "2026-01-31")[0];
  it("trims the fee to what's left under the cap, then stops", () => {
    const l = lease({ lateFeeCapCents: 10000 });
    expect(lateFeeFor(l, charge, 150000, "2026-01-20", 0)?.amountCents).toBe(7500);
    expect(lateFeeFor(l, charge, 150000, "2026-01-20", 7500)?.amountCents).toBe(2500);
    expect(lateFeeFor(l, charge, 150000, "2026-01-20", 10000)).toBeNull();
  });
});
