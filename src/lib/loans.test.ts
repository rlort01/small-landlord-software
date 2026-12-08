import { describe, expect, it } from "vitest";
import { addMonths, amortize, loanStatus, monthlyPayment } from "./loans";

describe("monthlyPayment", () => {
  it("matches the standard formula ($200,000, 6%, 30 years = $1,199.10)", () => {
    expect(monthlyPayment(20_000_000, 6, 360)).toBe(119_911);
  });
  it("handles zero interest", () => {
    expect(monthlyPayment(120_000, 0, 12)).toBe(10_000);
  });
});

describe("addMonths", () => {
  it("clamps to the end of shorter months", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2027-12-15", 1)).toBe("2028-01-15");
  });
});

describe("amortize", () => {
  const terms = { principalCents: 20_000_000, annualRate: 6, termMonths: 360, firstPaymentDate: "2025-01-01" };
  it("pays the loan off exactly", () => {
    const rows = amortize(terms);
    expect(rows).toHaveLength(360);
    expect(rows.at(-1)!.balanceCents).toBe(0);
    expect(rows.reduce((s, r) => s + r.principalCents, 0)).toBe(20_000_000);
  });
  it("splits the first payment into interest and principal", () => {
    const [first] = amortize(terms);
    expect(first.interestCents).toBe(100_000);
    expect(first.principalCents).toBe(19_911);
  });
  it("reports status on a date", () => {
    const s = loanStatus(terms, "2025-03-15");
    expect(s.paymentsMade).toBe(3);
    expect(s.next?.date).toBe("2025-04-01");
    expect(s.payoffDate).toBe("2054-12-01");
  });
});
