import { describe, expect, it } from "vitest";
import { type RollRow, matchesView, parseView, summarize } from "./dashboard";

const row = (over: Partial<RollRow>): RollRow => ({
  entity_id: "E", property_id: "P", property_name: "Maple", unit_id: Math.random().toString(), unit_label: "A",
  lease_id: "L", end_date: null, rent_cents: 100000, market_rent_cents: 110000,
  balance_due_cents: 0, deposit_held_cents: 100000, is_vacant: false, ...over,
});

const today = "2026-12-07";
const rows = [
  row({ balance_due_cents: 25000 }),
  row({ end_date: "2027-01-15" }),            // ends in 39 days
  row({ end_date: "2027-03-01" }),            // ends in 84 days
  row({ lease_id: null, rent_cents: null, is_vacant: true, deposit_held_cents: 0, market_rent_cents: 120000 }),
  row({ balance_due_cents: -5000 }),          // prepaid, not owed
];

describe("dashboard summary", () => {
  it("counts doors, occupancy, rent, balances and expiring leases", () => {
    const s = summarize(rows, today);
    expect(s).toMatchObject({
      doors: 5, occupied: 4, vacant: 1, occupancyPct: 80,
      monthlyRentCents: 400000, vacantMarketRentCents: 120000,
      balanceDueCents: 25000, owingCount: 1, depositsHeldCents: 400000, expiringCount: 1,
    });
  });

  it("filters rows for each drill-down view", () => {
    expect(rows.filter((r) => matchesView(r, "vacant", today))).toHaveLength(1);
    expect(rows.filter((r) => matchesView(r, "owed", today))).toHaveLength(1);
    expect(rows.filter((r) => matchesView(r, "expiring", today))).toHaveLength(1);
    expect(rows.filter((r) => matchesView(r, "occupied", today))).toHaveLength(4);
    expect(parseView("nope")).toBe("all");
    expect(summarize([], today).occupancyPct).toBeNull();
  });
});
