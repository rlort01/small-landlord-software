import { describe, expect, it } from "vitest";
import { isServedState, notServedMessage, SERVED_STATES } from "./launch-states";
import { normalizeRows } from "./import/mapping";

describe("launch states", () => {
  it("serves Georgia and Texas but not the excluded states", () => {
    expect(isServedState("GA")).toBe(true);
    expect(isServedState("tx")).toBe(true);
    for (const s of ["CA", "NY", "NJ", "WA", "OR", "MA", "IL", "MD", "MN", "CT", "CO", "DC", "PR"]) {
      expect(isServedState(s)).toBe(false);
    }
    expect(isServedState("ZZ")).toBe(false);
  });

  it("names the state in the message", () => {
    expect(notServedMessage("ca")).toBe("SkipPM isn't available for rentals in California yet.");
  });

  it("rejects imported rows in excluded states", () => {
    const out = normalizeRows([["1 Main St", "Denver", "Colorado", "80202"]], ["address_line1", "city", "state", "postal_code"]);
    expect(out[0].errors).toContain("SkipPM isn't available for rentals in Colorado yet.");
  });

  it("lists 39 served states", () => {
    expect(SERVED_STATES).toHaveLength(39);
  });
});
