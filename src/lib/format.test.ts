import { describe, expect, it } from "vitest";
import { dateTime, shortDate, todayIso } from "./format";

describe("dates in the business time zone", () => {
  it("doesn't jump to tomorrow in the evening", () => {
    expect(todayIso(new Date("2027-01-01T01:30:00Z"))).toBe("2026-12-31");
    expect(todayIso(new Date("2027-01-01T11:00:00Z"))).toBe("2027-01-01");
  });
  it("shows plain dates as written and timestamps on their local day", () => {
    expect(shortDate("2026-12-31")).toBe("Dec 31, 2026");
    expect(shortDate("2027-01-01T01:30:00+00:00")).toBe("Dec 31, 2026");
    expect(shortDate(null)).toBe("—");
    expect(dateTime("2027-01-01T01:30:00Z")).toMatch(/Dec 31, 2026.*8:30/);
  });
});
