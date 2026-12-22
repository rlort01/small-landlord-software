import { describe, expect, it } from "vitest";
import { undoBlockedReason } from "./undo";

describe("undoBlockedReason", () => {
  it("allows mistakes an owner can make by hand", () => {
    for (const source_type of ["rent_charge", "late_fee", "payment", "expense", "bill", "bill_payment", "owner_distribution"]) {
      expect(undoBlockedReason({ source_type })).toBeNull();
    }
  });
  it("sends everything with its own undo, or none, elsewhere", () => {
    expect(undoBlockedReason({ source_type: "payment", idempotency_key: "payment:abc" })).toMatch(/Stripe/);
    expect(undoBlockedReason({ source_type: "expense", idempotency_key: "loan_payment:abc" })).toMatch(/Loans/);
    expect(undoBlockedReason({ source_type: "recurring_charge", idempotency_key: "moveout-extra:abc" })).toMatch(/settlement/);
    expect(undoBlockedReason({ source_type: "reversal" })).not.toBeNull();
    expect(undoBlockedReason({ source_type: "opening_balance" })).not.toBeNull();
  });
});
