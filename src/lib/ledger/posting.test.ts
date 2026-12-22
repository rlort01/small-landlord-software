import { describe, expect, it } from "vitest";
import {
  type JournalEntryDraft,
  UnbalancedEntryError,
  chargeDeposit,
  chargeTenant,
  importedBalanceEntry,
  importedDepositEntry,
  ownerTransfer,
  receivePayment,
  recordExpense,
  settleDepositAtMoveOut,
  payoutEntry,
  validateEntry,
} from "./posting";

const lease = { entityId: "E1", propertyId: "P1", unitId: "U1", leaseId: "L1", tenantId: "T1" };

const totals = (e: JournalEntryDraft) => ({
  debits: e.lines.reduce((s, l) => s + (l.debitCents ?? 0), 0),
  credits: e.lines.reduce((s, l) => s + (l.creditCents ?? 0), 0),
});

const net = (e: JournalEntryDraft, account: string) =>
  e.lines.filter((l) => l.account === account).reduce((s, l) => s + (l.debitCents ?? 0) - (l.creditCents ?? 0), 0);

describe("validateEntry", () => {
  const base = { entityId: "E1", entryDate: "2026-01-01", sourceType: "adjustment" as const };
  it("rejects unbalanced, one-line, two-sided and fractional entries", () => {
    expect(() => validateEntry({ ...base, lines: [{ account: "a", debitCents: 1 }, { account: "b", creditCents: 2 }] })).toThrow(UnbalancedEntryError);
    expect(() => validateEntry({ ...base, lines: [{ account: "a", debitCents: 1 }] })).toThrow(UnbalancedEntryError);
    expect(() => validateEntry({ ...base, lines: [{ account: "a", debitCents: 1, creditCents: 1 }, { account: "b" }] })).toThrow(UnbalancedEntryError);
    expect(() => validateEntry({ ...base, lines: [{ account: "a", debitCents: 1.5 }, { account: "b", creditCents: 1.5 }] })).toThrow();
  });
});

describe("posting rules", () => {
  it("rent charge: receivable up, income up", () => {
    const e = chargeTenant({ lease, date: "2026-01-01", amountCents: 150000, income: "rent_income", sourceType: "rent_charge", memo: "Jan rent", idempotencyKey: "rent:L1:2026-01" });
    expect(net(e, "accounts_receivable")).toBe(150000);
    expect(net(e, "rent_income")).toBe(-150000);
    expect(e.lines.every((l) => l.leaseId === "L1")).toBe(true);
  });

  it("deposit is a liability, not income", () => {
    const e = chargeDeposit(lease, "2026-01-01", 150000);
    expect(net(e, "security_deposits_held")).toBe(-150000);
    expect(e.lines.some((l) => l.account.endsWith("income"))).toBe(false);
  });

  it("ACH payment lands in transit; owner-paid fee is an expense", () => {
    const e = receivePayment({ lease, date: "2026-01-03", amountCents: 150000, method: "ach", ownerPaidFeeCents: 500, paymentId: "pi_1" });
    expect(net(e, "accounts_receivable")).toBe(-150000); // tenant gets full credit
    expect(net(e, "payments_in_transit")).toBe(149500);
    expect(net(e, "payment_processing_fees")).toBe(500);
    expect(e.idempotencyKey).toBe("payment:pi_1");
    expect(totals(e).debits).toBe(totals(e).credits);
  });

  it("cash payment goes straight to operating cash", () => {
    const e = receivePayment({ lease, date: "2026-01-03", amountCents: 1000, method: "cash" });
    expect(net(e, "cash_operating")).toBe(1000);
  });

  it("payout moves rent from transit to the bank and books Stripe's cut as a fee", () => {
    const e = payoutEntry({ entityId: "E1", date: "2026-01-05", payoutId: "po_1", payoutCents: 149500, rentCents: 150000 });
    expect(net(e, "cash_operating")).toBe(149500);
    expect(net(e, "payments_in_transit")).toBe(-150000);
    expect(net(e, "payment_processing_fees")).toBe(500);
    expect(e.idempotencyKey).toBe("payout:po_1");
  });
  it("payout that takes money back, for a returned payment, posts the other way", () => {
    const e = payoutEntry({ entityId: "E1", date: "2026-01-05", payoutId: "po_2", payoutCents: -150400, rentCents: -150000 });
    expect(net(e, "cash_operating")).toBe(-150400);
    expect(net(e, "payments_in_transit")).toBe(150000);
    expect(net(e, "payment_processing_fees")).toBe(400);
  });

  it("expense tags property and vendor", () => {
    const e = recordExpense({ entityId: "E1", date: "2026-01-09", amountCents: 32000, expense: "repairs", propertyId: "P1", vendorId: "V1", memo: "Plumber" });
    expect(e.lines[0]).toMatchObject({ account: "repairs", debitCents: 32000, vendorId: "V1", propertyId: "P1" });
  });

  it("owner transfers hit equity", () => {
    expect(net(ownerTransfer({ entityId: "E1", date: "2026-01-01", amountCents: 500, direction: "contribution" }), "owner_contributions")).toBe(-500);
    expect(net(ownerTransfer({ entityId: "E1", date: "2026-01-01", amountCents: 500, direction: "distribution" }), "owner_distributions")).toBe(500);
  });

  it("rejects zero and negative amounts", () => {
    expect(() => chargeDeposit(lease, "2026-01-01", 0)).toThrow();
    expect(() => receivePayment({ lease, date: "2026-01-01", amountCents: -5, method: "ach" })).toThrow();
    expect(() => receivePayment({ lease, date: "2026-01-01", amountCents: 100, method: "ach", ownerPaidFeeCents: 100 })).toThrow();
  });
});

describe("settleDepositAtMoveOut", () => {
  it("applies to balance, then damages, refunds the rest", () => {
    const r = settleDepositAtMoveOut({ lease, settlementId: "S1", date: "2026-12-31", depositHeldCents: 150000, balanceDueCents: 20000, damagesCents: 30000 });
    expect(r.refundCents).toBe(100000);
    expect(r.stillOwedCents).toBe(0);
    expect(net(r.entry, "security_deposits_held")).toBe(150000);
    expect(net(r.entry, "accounts_receivable")).toBe(-20000);
    expect(net(r.entry, "deposit_forfeiture_income")).toBe(-30000);
    expect(net(r.entry, "cash_operating")).toBe(-100000);
    expect(r.entry.sourceType).toBe("deposit_refund");
  });

  it("reports what is still owed when the deposit runs out", () => {
    const r = settleDepositAtMoveOut({ lease, settlementId: "S1", date: "2026-12-31", depositHeldCents: 100000, balanceDueCents: 80000, damagesCents: 50000 });
    expect(r.refundCents).toBe(0);
    expect(r.stillOwedCents).toBe(30000);
    expect(r.entry.sourceType).toBe("deposit_applied");
    // The uncovered damages are charged, so the tenant's ledger shows all of what they owe.
    expect(net(r.extraCharge!, "accounts_receivable")).toBe(30000);
    expect(net(r.entry, "accounts_receivable")).toBe(-80000);
  });

  it("adds a tenant's credit to the refund, from the chosen account", () => {
    const r = settleDepositAtMoveOut({ lease, settlementId: "S1", date: "2026-12-31", depositHeldCents: 100000, balanceDueCents: -25000, damagesCents: 10000, refundFrom: "bank-2" });
    expect(r.refundCents).toBe(115000);
    expect(net(r.entry, "accounts_receivable")).toBe(25000);
    expect(net(r.entry, "bank-2")).toBe(-115000);
    expect(r.extraCharge).toBeNull();
  });
});

describe("imported opening balances", () => {
  it("books a held deposit as a liability, not a tenant charge", () => {
    const e = importedDepositEntry(lease, "2026-12-31", 120000);
    expect(net(e, "security_deposits_held")).toBe(-120000);
    expect(net(e, "opening_balance_equity")).toBe(120000);
    expect(net(e, "accounts_receivable")).toBe(0);
    expect(e.idempotencyKey).toBe("deposit:L1");
  });
  it("books money owed as receivable and a prepayment as a credit the next rent charge uses", () => {
    expect(net(importedBalanceEntry(lease, "2026-12-31", 15000), "accounts_receivable")).toBe(15000);
    const pre = importedBalanceEntry(lease, "2026-12-31", -5000);
    expect(net(pre, "accounts_receivable")).toBe(-5000);
    expect(totals(pre).debits).toBe(totals(pre).credits);
    expect(() => importedBalanceEntry(lease, "2026-12-31", 0)).toThrow();
  });
});
