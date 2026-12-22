import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { LeaseTerms } from "../leases/charges";
import { rentChargesThrough } from "../leases/charges";
import { billThrough, planCharges, planLateFee, syncLease } from "./lease-charges";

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

describe("billThrough", () => {
  const ended = { status: "ended", move_out_date: "2026-11-15", end_date: "2027-05-31" };
  it("stops an ended lease at move-out", () => {
    expect(billThrough(ended, "2026-12-07")).toBe("2026-11-15");
    expect(planCharges(ctx, terms, 0, billThrough(ended, "2026-12-07")).map((x) => x.idempotencyKey)).toEqual(["rent:L:2026-10", "rent:L:2026-11"]);
  });
  it("keeps billing until a move-out date that is still ahead", () => {
    expect(billThrough(ended, "2026-11-01")).toBe("2026-11-01");
  });
  it("never limits an active lease", () => {
    expect(billThrough({ ...ended, status: "active" }, "2026-12-07")).toBe("2026-12-07");
  });
});

/** Just enough of the Supabase client for one lease. */
function fakeDb(opts: { balance: number; clearing: number[] }) {
  const keys: string[] = [];
  const lease = {
    id: "L", status: "active", move_out_date: null, unit_id: "U", start_date: "2026-10-01", end_date: null, rent_cents: 150000, rent_due_day: 1,
    deposit_cents: 0, prorate_first_month: true, late_fee_grace_days: 5, late_fee_type: "flat", late_fee_amount: 7500, billing_start_date: null,
    units: { property_id: "P", properties: { entity_id: "E" } }, lease_tenants: [{ tenant_id: "T", is_primary: true }],
  };
  const tables: Record<string, unknown> = {
    leases: lease, lease_balances: { balance_due_cents: opts.balance }, payments: opts.clearing.map((amount_cents) => ({ amount_cents })),
  };
  const db = {
    from: (table: string) => {
      const result = { data: tables[table], error: null };
      const q = { select: () => q, eq: () => q, single: async () => result, then: (ok: (r: typeof result) => unknown) => Promise.resolve(result).then(ok) };
      return q;
    },
    rpc: async (_fn: string, args: { p_idempotency_key: string }) => { keys.push(args.p_idempotency_key); return { data: "entry", error: null }; },
  };
  return { db: db as unknown as SupabaseClient, keys };
}

describe("syncLease late fees", () => {
  it("charges no late fee while a bank payment for the balance is clearing", async () => {
    const { db, keys } = fakeDb({ balance: 150000, clearing: [150000] });
    expect((await syncLease(db, "L", "2026-12-07")).lateFee).toBe(false);
    expect(keys).not.toContain("late:L:2026-12");
  });
  it("charges it when nothing is clearing", async () => {
    const { db, keys } = fakeDb({ balance: 150000, clearing: [] });
    expect((await syncLease(db, "L", "2026-12-07")).lateFee).toBe(true);
    expect(keys).toContain("late:L:2026-12");
  });
});
