import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { LeaseTerms } from "../leases/charges";
import { rentChargesThrough } from "../leases/charges";
import { type LoadedLease, planCharges, planCorrections, planLateFee, syncLease } from "./lease-charges";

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

describe("planCorrections", () => {
  const loaded = (o: Partial<LeaseTerms> = {}, depositCents = 0): LoadedLease => ({ ctx, terms: { ...terms, ...o }, depositCents, status: "active" });
  const line = (idempotency_key: string, cents: number, o = {}) =>
    ({ source_type: "rent_charge", idempotency_key, charge_cents: Math.max(cents, 0), payment_cents: Math.max(-cents, 0), is_reversed: false, ...o });
  const amounts = (l: LoadedLease, ledger: ReturnType<typeof line>[], asOf: string) =>
    planCorrections(l, ledger, asOf, "test").map((d) => {
      const ar = d.lines.find((x) => x.account === "accounts_receivable")!;
      return [d.idempotencyKey, (ar.debitCents ?? 0) - (ar.creditCents ?? 0)];
    });
  const oct = line("rent:L:2026-10", 150000), nov = line("rent:L:2026-11", 150000), dec = line("rent:L:2026-12", 150000);

  it("changes nothing when the ledger already matches", () => {
    expect(amounts(loaded(), [oct, nov, dec], "2026-12-07")).toEqual([]);
  });
  it("credits rent billed past the move-out date", () => {
    expect(amounts(loaded({ endDate: "2026-11-15" }), [oct, nov, dec], "2026-12-07")).toEqual([
      ["rent:L:2026-11:adj:1", -75000], ["rent:L:2026-12:adj:1", -150000],
    ]);
  });
  it("corrects the rent once, not again on the next edit", () => {
    const l = loaded({ rentCents: 160000 });
    expect(amounts(l, [oct], "2026-10-07")).toEqual([["rent:L:2026-10:adj:1", 10000]]);
    expect(amounts(l, [oct, line("rent:L:2026-10:adj:1", 10000)], "2026-10-07")).toEqual([]);
  });
  it("leaves a charge the owner undid alone", () => {
    expect(amounts(loaded({ rentCents: 160000 }), [line("rent:L:2026-10", 150000, { is_reversed: true })], "2026-10-07")).toEqual([]);
  });
  it("keeps this month's rent when the due day moves later in the month", () => {
    expect(amounts(loaded({ rentDueDay: 15 }), [dec], "2026-12-07")).toEqual([]);
  });
  it("corrects the deposit both ways, but never an imported one", () => {
    const dep = line("deposit:L", 150000);
    expect(amounts(loaded({}, 170000), [dep], "2026-10-07")).toEqual([["deposit:L:adj:1", 20000]]);
    expect(amounts(loaded({}, 100000), [dep], "2026-10-07")).toEqual([["deposit:L:adj:1", -50000]]);
    expect(amounts(loaded({ billingStartDate: "2026-10-01" }, 100000), [dep], "2026-10-07")).toEqual([]);
  });
});

/** Just enough of the Supabase client for one lease. */
function fakeDb(opts: { paid?: number; clearing?: number[]; lease?: object; ledger?: object[] }) {
  const keys: string[] = [];
  const lease = {
    id: "L", status: "active", move_out_date: null, unit_id: "U", start_date: "2026-10-01", end_date: null, rent_cents: 150000, rent_due_day: 1,
    deposit_cents: 0, prorate_first_month: true, late_fee_grace_days: 5, late_fee_type: "flat", late_fee_amount: 7500, billing_start_date: null,
    after_end: "month_to_month", prorate_last_month: true, late_fee_cap_cents: null, lease_rent_changes: [], lease_recurring_charges: [],
    units: { property_id: "P", properties: { entity_id: "E" } }, lease_tenants: [{ tenant_id: "T", is_primary: true }],
    ...opts.lease,
  };
  const tables: Record<string, unknown> = {
    leases: lease, lease_ledger: opts.ledger ?? [{ source_type: "payment", charge_cents: 0, payment_cents: opts.paid ?? 0, idempotency_key: null }],
    payments: (opts.clearing ?? []).map((amount_cents) => ({ amount_cents })),
  };
  const db = {
    from: (table: string) => {
      const result = { data: tables[table], error: null };
      const q = { select: () => q, eq: () => q, order: () => q, range: () => q, single: async () => result, then: (ok: (r: typeof result) => unknown) => Promise.resolve(result).then(ok) };
      return q;
    },
    rpc: async (_fn: string, args: { p_idempotency_key: string }) => { keys.push(args.p_idempotency_key); return { data: "entry", error: null }; },
  };
  return { db: db as unknown as SupabaseClient, keys };
}

describe("syncLease late fees", () => {
  it("charges no late fee while a bank payment for the balance is clearing", async () => {
    const { db, keys } = fakeDb({ paid: 300000, clearing: [150000] });
    expect((await syncLease(db, "L", "2026-12-07")).lateFee).toBe(false);
    expect(keys).not.toContain("late:L:2026-12");
  });
  it("charges it when nothing is clearing", async () => {
    const { db, keys } = fakeDb({ paid: 300000 });
    expect((await syncLease(db, "L", "2026-12-07")).lateFee).toBe(true);
    expect(keys).toContain("late:L:2026-12");
  });
  it("charges no late fee when only an earlier late fee is unpaid", async () => {
    const ledger = [
      ...["10", "11", "12"].map((m) => ({ source_type: "rent_charge", charge_cents: 150000, payment_cents: 0, idempotency_key: `rent:L:2026-${m}` })),
      { source_type: "late_fee", charge_cents: 7500, payment_cents: 0, idempotency_key: "late:L:2026-11" },
      { source_type: "payment", charge_cents: 0, payment_cents: 450000, idempotency_key: null },
    ];
    expect(await syncLease(fakeDb({ ledger }).db, "L", "2026-12-07")).toMatchObject({ posted: 0, lateFee: false });
  });
  it("never bills a charge the owner undid again", async () => {
    const ledger = [{ source_type: "rent_charge", charge_cents: 150000, payment_cents: 0, idempotency_key: "rent:L:2026-10", is_reversed: true }];
    const { db, keys } = fakeDb({ ledger });
    await syncLease(db, "L", "2026-10-02");
    expect(keys).toEqual([]);
  });
  it("bills rent due after a move-out later the same month, and no late fee after that", async () => {
    const lease = { status: "ended", move_out_date: "2026-10-20", rent_due_day: 15 };
    const { db, keys } = fakeDb({ lease });
    expect((await syncLease(db, "L", "2026-10-31")).lateFee).toBe(false);
    expect(keys).toEqual(["rent:L:2026-10"]);
  });
});
