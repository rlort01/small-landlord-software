import { describe, expect, it } from "vitest";
import { currentDueDate, nextDueDate } from "./notifications";

describe("due dates", () => {
  it("finds the next due date, rolling into next month and year", () => {
    expect(nextDueDate("2026-12-01", 1)).toBe("2026-12-01");
    expect(nextDueDate("2026-12-02", 1)).toBe("2027-01-01");
    expect(nextDueDate("2026-03-10", 15)).toBe("2026-03-15");
  });
  it("finds the current period's due date", () => {
    expect(currentDueDate("2026-12-07", 1)).toBe("2026-12-01");
    expect(currentDueDate("2027-01-03", 5)).toBe("2026-12-05");
  });
});
