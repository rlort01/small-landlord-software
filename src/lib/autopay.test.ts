import { describe, expect, it } from "vitest";
import { autopayDueDate, consentText } from "./autopay";

describe("autopayDueDate", () => {
  it("charges on the due date and a few days after, if a run was missed", () => {
    expect(autopayDueDate("2027-01-01", 1, "2026-12-15")).toBe("2027-01-01");
    expect(autopayDueDate("2027-01-06", 1, "2026-12-15")).toBe("2027-01-01");
    expect(autopayDueDate("2027-01-07", 1, "2026-12-15")).toBeNull();
    expect(autopayDueDate("2026-12-31", 1, "2026-11-15")).toBeNull();
  });
  it("waits for the next due date when the tenant signs up late", () => {
    expect(autopayDueDate("2027-01-03", 1, "2027-01-02")).toBeNull();
    expect(autopayDueDate("2027-02-01", 1, "2027-01-02")).toBe("2027-02-01");
  });
});

describe("consentText", () => {
  it("names who charges, what, and the most it can be", () => {
    const t = consentText({ owner: "Oak LLC", method: "ach", maxCents: 200000 });
    expect(t).toContain("Oak LLC");
    expect(t).toContain("bank account");
    expect(t).toContain("$2,000.00");
  });
});
