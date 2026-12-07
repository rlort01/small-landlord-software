import { describe, expect, it } from "vitest";
import { allocate, mulRound } from "./money";

describe("allocate", () => {
  it("splits to the cent and always sums to the total", () => {
    expect(allocate(10000, [50, 50])).toEqual([5000, 5000]);
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
    for (const total of [1, 7, 99999, 123457]) {
      const parts = allocate(total, [33.333, 33.333, 33.334]);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
    }
  });
  it("rejects bad input", () => {
    expect(() => allocate(100, [0, 0])).toThrow();
    expect(() => allocate(1.5, [1])).toThrow();
  });
});

describe("mulRound", () => {
  it("rounds half away from zero", () => {
    expect(mulRound(5, 1, 2)).toBe(3);
    expect(mulRound(-5, 1, 2)).toBe(-3);
  });
});
