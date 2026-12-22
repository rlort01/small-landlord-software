import { describe, expect, it } from "vitest";
import { rentInPayout } from "./payouts";

const known = new Map([["pi_1", 150000], ["pi_2", 90000]]);

describe("rentInPayout", () => {
  it("counts the rent, not the card fee the tenant paid on top", () => {
    expect(rentInPayout([
      { type: "charge", amount: 154515, paymentIntent: "pi_1" }, { type: "payment", amount: 90000, paymentIntent: "pi_2" },
    ], known)).toBe(240000);
  });
  it("takes a returned payment's rent back out", () => {
    expect(rentInPayout([
      { type: "payment", amount: 150000, paymentIntent: "pi_1" }, { type: "payment_failure_refund", amount: -90000, paymentIntent: "pi_2" },
    ], known)).toBe(60000);
  });
  it("leaves Stripe's own fees out and keeps an unknown charge visible", () => {
    expect(rentInPayout([
      { type: "stripe_fee", amount: -200, paymentIntent: null }, { type: "charge", amount: 5000, paymentIntent: "pi_other" },
    ], known)).toBe(5000);
  });
});
