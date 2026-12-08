import { describe, expect, it } from "vitest";
import { fromGoogleComponents, parseCensusMatch, sameAddress, titleCase } from "./parse";

describe("address parsing", () => {
  it("parses a Census match", () => {
    expect(parseCensusMatch("4600 SILVER HILL RD, WASHINGTON, DC, 20233")).toEqual({
      line1: "4600 Silver Hill Rd", city: "Washington", state: "DC", postalCode: "20233",
    });
  });
  it("keeps compass points and ordinals", () => {
    expect(titleCase("123 NW 21st ST")).toBe("123 NW 21st St");
  });
  it("rejects malformed Census matches", () => {
    expect(parseCensusMatch("SOMEWHERE")).toBeNull();
    expect(parseCensusMatch("1 MAIN ST, AUSTIN, TEXAS, 78701")).toBeNull();
  });
  it("builds from Google components", () => {
    const a = fromGoogleComponents([
      { longText: "500", types: ["street_number"] },
      { longText: "Congress Avenue", shortText: "Congress Ave", types: ["route"] },
      { longText: "4", types: ["subpremise"] },
      { longText: "Austin", types: ["locality", "political"] },
      { longText: "Texas", shortText: "TX", types: ["administrative_area_level_1"] },
      { longText: "78701", types: ["postal_code"] },
      { longText: "1234", types: ["postal_code_suffix"] },
    ]);
    expect(a).toEqual({ line1: "500 Congress Ave", line2: "Unit 4", city: "Austin", state: "TX", postalCode: "78701-1234" });
  });
  it("returns null when Google lacks a street", () => {
    expect(fromGoogleComponents([{ longText: "Austin", types: ["locality"] }])).toBeNull();
  });
  it("compares addresses loosely", () => {
    expect(sameAddress(
      { line1: "1 Main St.", city: "austin", state: "tx", postalCode: "78701-0001" },
      { line1: "1 MAIN ST", city: "Austin", state: "TX", postalCode: "78701" },
    )).toBe(true);
  });
});
