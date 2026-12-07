import { describe, expect, it } from "vitest";
import { necThresholdCents } from "./vendors";

describe("1099-NEC threshold", () => {
  it("is $600 through 2025 and $2,000 from 2026", () => {
    expect(necThresholdCents(2025)).toBe(60000);
    expect(necThresholdCents(2026)).toBe(200000);
  });
});
