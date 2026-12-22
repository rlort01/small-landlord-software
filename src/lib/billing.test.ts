import { describe, expect, it } from "vitest";
import { isCurrent } from "./billing";

const now = new Date("2026-12-22T12:00:00Z");
const live = (subscription_status: string, trial_ends_at: string | null = null) => ({ billing_mode: "live", subscription_status, trial_ends_at });

describe("isCurrent", () => {
  it("never limits a test-mode account", () => {
    expect(isCurrent({ ...live("canceled"), billing_mode: "sandbox" }, now)).toBe(true);
  });
  it("allows paying accounts, retries on a failed payment, and running trials", () => {
    expect(isCurrent(live("active"), now)).toBe(true);
    expect(isCurrent(live("past_due"), now)).toBe(true);
    expect(isCurrent(live("trialing", "2026-12-23T00:00:00Z"), now)).toBe(true);
  });
  it("stops ended trials and plans", () => {
    expect(isCurrent(live("trialing", "2026-12-22T00:00:00Z"), now)).toBe(false);
    expect(isCurrent(live("trialing"), now)).toBe(false);
    for (const s of ["unpaid", "canceled", "incomplete"]) expect(isCurrent(live(s), now)).toBe(false);
  });
});
