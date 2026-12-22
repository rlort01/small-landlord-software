import { describe, expect, it } from "vitest";
import { dateTime, shortDate, todayIso } from "./format";

describe("dates in the account's time zone", () => {
  it("doesn't jump to tomorrow in the evening", () => {
    expect(todayIso(undefined, new Date("2027-01-01T01:30:00Z"))).toBe("2026-12-31");
    expect(todayIso(undefined, new Date("2027-01-01T11:00:00Z"))).toBe("2027-01-01");
  });
  it("follows the account's own zone", () => {
    const at = "2027-01-01T06:30:00Z"; // 1:30 AM Eastern, 10:30 PM Pacific the day before
    expect(todayIso("America/New_York", new Date(at))).toBe("2027-01-01");
    expect(todayIso("America/Los_Angeles", new Date(at))).toBe("2026-12-31");
    expect(shortDate(at, "America/Los_Angeles")).toBe("Dec 31, 2026");
    expect(shortDate("2027-01-01", "Pacific/Honolulu")).toBe("Jan 1, 2027");
  });
  it("shows plain dates as written and timestamps on their local day", () => {
    expect(shortDate("2026-12-31")).toBe("Dec 31, 2026");
    expect(shortDate("2027-01-01T01:30:00+00:00")).toBe("Dec 31, 2026");
    expect(shortDate(null)).toBe("—");
    expect(dateTime("2027-01-01T01:30:00Z")).toMatch(/Dec 31, 2026.*8:30/);
  });
});
