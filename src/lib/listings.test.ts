import { describe, expect, it } from "vitest";
import { listingPhotoPath, localToUtc, splitList, stateTimeZone } from "./listings";

describe("splitList", () => {
  it("trims, de-duplicates and caps", () => {
    expect(splitList("Parking, Washer\nparking\n  Dishwasher ", { max: 2, maxLength: 40, commas: true })).toEqual(["Parking", "Washer"]);
    expect(splitList("Do you smoke?\n\nHow many people?", { max: 10, maxLength: 200 })).toEqual(["Do you smoke?", "How many people?"]);
    expect(splitList(null, { max: 3, maxLength: 5 })).toEqual([]);
  });
});

describe("localToUtc", () => {
  it("converts wall time in a zone, across DST", () => {
    expect(localToUtc("2026-07-01T10:00", "America/New_York")).toBe("2026-07-01T14:00:00.000Z");
    expect(localToUtc("2026-12-01T10:00", "America/New_York")).toBe("2026-12-01T15:00:00.000Z");
    expect(localToUtc("2026-12-01T10:00", "America/Phoenix")).toBe("2026-12-01T17:00:00.000Z");
  });
  it("rejects bad input", () => {
    expect(() => localToUtc("tomorrow", "America/Chicago")).toThrow();
  });
});

describe("helpers", () => {
  it("maps states to zones", () => {
    expect(stateTimeZone("tx")).toBe("America/Chicago");
    expect(stateTimeZone("CA")).toBe("America/Los_Angeles");
    expect(stateTimeZone(null)).toBe("America/New_York");
  });
  it("builds safe photo paths", () => {
    expect(listingPhotoPath("w", "l", "My House.JPEG", "abc")).toBe("w/l/abc.jpeg");
  });
});
