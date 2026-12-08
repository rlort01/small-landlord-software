import { describe, expect, it } from "vitest";
import { cardFeeCents, providerFor, providerStatus, totalCharged } from "./payments";
import { planForDoors, PLAN_PRICES_CENTS } from "./billing";

describe("payments", () => {
  it("charges a card fee and keeps ACH free", () => {
    expect(cardFeeCents(150000)).toBe(4485 + 30);
    expect(totalCharged(150000, "ach")).toEqual({ fee: 0, total: 150000 });
    expect(totalCharged(1000, "card")).toEqual({ fee: 60, total: 1060 });
  });
  it("falls back to sandbox when no keys are set", () => {
    const none = providerStatus({});
    expect(providerFor("card", none)).toBe("sandbox");
    expect(providerFor("ach", none)).toBe("sandbox");
    const stripe = providerStatus({ STRIPE_SECRET_KEY: "sk_test_x" });
    expect(providerFor("card", stripe)).toBe("stripe");
    expect(providerFor("ach", stripe)).toBe("sandbox");
    const moovKeys = { MOOV_PUBLIC_KEY: "p", MOOV_SECRET_KEY: "s", MOOV_PLATFORM_ACCOUNT_ID: "a", PLAID_CLIENT_ID: "c", PLAID_SECRET: "x" };
    expect(providerFor("ach", providerStatus(moovKeys))).toBe("sandbox"); // no service key: webhooks couldn't settle
    expect(providerFor("ach", providerStatus({ ...moovKeys, SUPABASE_SECRET_KEY: "k" }))).toBe("moov");
    expect(providerFor("card", providerStatus({ ...moovKeys, SUPABASE_SECRET_KEY: "k" }))).toBe("sandbox");
  });
});

describe("billing", () => {
  it("picks the smallest plan for a door count", () => {
    expect(planForDoors(1)).toBe("solo");
    expect(planForDoors(4)).toBe("starter");
    expect(planForDoors(11)).toBe("growth");
    expect(planForDoors(50)).toBe("portfolio");
    expect(planForDoors(51)).toBeNull();
    expect(PLAN_PRICES_CENTS.growth.year).toBe(59000);
  });
});
