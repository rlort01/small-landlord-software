import { describe, expect, it } from "vitest";
import { achFeeCents, cardFeeCents, providerFor, providerStatus, totalCharged } from "./payments";
import { connectAccountReady } from "./integrations/stripe-connect-status";
import { planForDoors, PLAN_PRICES_CENTS } from "./billing";

describe("payments", () => {
  it("charges a card fee and keeps ACH free", () => {
    expect(cardFeeCents(150000)).toBe(4485 + 30);
    expect(totalCharged(150000, "ach")).toEqual({ fee: 0, total: 150000 });
    expect(totalCharged(1000, "card")).toEqual({ fee: 60, total: 1060 });
  });
  it("passes the bank fee to tenants only when the owner chooses", () => {
    expect(achFeeCents(10000)).toBe(80);
    expect(achFeeCents(150000)).toBe(500); // capped at $5
    expect(achFeeCents(1)).toBe(1);
    expect(totalCharged(150000, "ach", { achFeeToTenant: true })).toEqual({ fee: 500, total: 150500 });
    expect(totalCharged(150000, "ach", { achFeeToTenant: false })).toEqual({ fee: 0, total: 150000 });
  });
  it("falls back to sandbox when no keys are set", () => {
    const none = providerStatus({});
    expect(providerFor("card", none)).toBe("sandbox");
    expect(providerFor("ach", none)).toBe("sandbox");
    const stripe = providerStatus({ STRIPE_SECRET_KEY: "sk_test_x" });
    expect(providerFor("card", stripe)).toBe("stripe");
    expect(providerFor("ach", stripe)).toBe("sandbox");
    const connect = { STRIPE_SECRET_KEY: "sk_test_x", STRIPE_CONNECT_ENABLED: "true" };
    expect(providerFor("ach", providerStatus(connect))).toBe("sandbox"); // no service key: webhooks couldn't settle
    expect(providerFor("ach", providerStatus({ ...connect, SUPABASE_SECRET_KEY: "k" }))).toBe("stripe");
    expect(providerFor("card", providerStatus({ ...connect, SUPABASE_SECRET_KEY: "k" }))).toBe("stripe");
    expect(providerStatus({ STRIPE_CONNECT_ENABLED: "true", SUPABASE_SECRET_KEY: "k" }).connect).toBe(false);
  });
});

describe("billing", () => {
  it("picks the smallest plan for a door count", () => {
    expect(planForDoors(1)).toBe("free");
    expect(planForDoors(2)).toBe("solo");
    expect(planForDoors(4)).toBe("starter");
    expect(planForDoors(11)).toBe("growth");
    expect(planForDoors(50)).toBe("portfolio");
    expect(planForDoors(51)).toBeNull();
    expect(PLAN_PRICES_CENTS.growth.year).toBe(59000);
  });
});

describe("stripe connect", () => {
  it("treats an owner as ready only when bank and card charges and payouts are on", () => {
    const caps = { card_payments: "active", us_bank_account_ach_payments: "active" };
    expect(connectAccountReady({ id: "acct_1", charges_enabled: true, payouts_enabled: true, capabilities: caps })).toBe(true);
    expect(connectAccountReady({ id: "acct_1", charges_enabled: true, payouts_enabled: false, capabilities: caps })).toBe(false);
    expect(connectAccountReady({ id: "acct_1", charges_enabled: false, payouts_enabled: true, capabilities: caps })).toBe(false);
    expect(connectAccountReady({ id: "acct_1", charges_enabled: true, payouts_enabled: true, capabilities: { ...caps, us_bank_account_ach_payments: "pending" } })).toBe(false);
    expect(connectAccountReady({ id: "acct_1" })).toBe(false);
  });
});
