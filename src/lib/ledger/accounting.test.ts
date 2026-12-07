import { describe, expect, it } from "vitest";
import {
  type JournalEntryDraft,
  billEntry,
  billPaymentEntry,
  expenseEntry,
  openingBalanceEntry,
  ownerTransferEntry,
} from "./posting";

const net = (e: JournalEntryDraft, account: string) =>
  e.lines.filter((l) => l.account === account).reduce((s, l) => s + (l.debitCents ?? 0) - (l.creditCents ?? 0), 0);

describe("owner accounting entries", () => {
  it("expense: expense up, chosen bank down, vendor tagged on the expense line", () => {
    const e = expenseEntry({ entityId: "E1", date: "2026-02-01", amountCents: 12500, expenseAccount: "5900", paidFromAccount: "1020", propertyId: "P1", vendorId: "V1", memo: "Faucet" });
    expect(net(e, "5900")).toBe(12500);
    expect(net(e, "1020")).toBe(-12500);
    expect(e.lines[0].vendorId).toBe("V1");
  });

  it("bill then payment nets accounts payable to zero and is idempotent per bill", () => {
    const bill = billEntry({ billId: "B1", entityId: "E1", date: "2026-02-01", amountCents: 45000, expenseAccount: "repairs", vendorId: "V1", memo: "Plumber" });
    const pay = billPaymentEntry({ billId: "B1", entityId: "E1", date: "2026-02-15", amountCents: 45000, paidFromAccount: "cash_operating", vendorId: "V1", memo: "Paid plumber" });
    expect(net(bill, "accounts_payable") + net(pay, "accounts_payable")).toBe(0);
    expect(net(bill, "repairs")).toBe(45000);
    expect(net(pay, "cash_operating")).toBe(-45000);
    expect(bill.idempotencyKey).toBe("bill:B1");
    expect(pay.idempotencyKey).toBe("bill-payment:B1");
  });

  it("opening balance and owner transfers hit the chosen bank account", () => {
    expect(net(openingBalanceEntry({ entityId: "E1", date: "2026-01-01", amountCents: 1000, bankAccount: "1020" }), "1020")).toBe(1000);
    const out = ownerTransferEntry({ entityId: "E1", date: "2026-03-01", amountCents: 5000, direction: "distribution", bankAccount: "1020" });
    expect(net(out, "1020")).toBe(-5000);
    expect(net(out, "owner_distributions")).toBe(5000);
    expect(net(out, "cash_operating")).toBe(0);
  });

  it("rejects zero and negative amounts", () => {
    expect(() => expenseEntry({ entityId: "E1", date: "2026-02-01", amountCents: 0, expenseAccount: "5900", paidFromAccount: "1000", memo: "x" })).toThrow();
    expect(() => billEntry({ billId: "B", entityId: "E1", date: "2026-02-01", amountCents: -5, expenseAccount: "5900", memo: "x" })).toThrow();
  });
});
