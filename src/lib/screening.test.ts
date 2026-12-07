import { describe, expect, it } from "vitest";
import { sandboxScreening } from "./screening";
import { verifyStripeSignature } from "./integrations/stripe-signature";

describe("sandboxScreening", () => {
  it("is stable and labelled as sample data", () => {
    const a = sandboxScreening("Rae Renter");
    expect(sandboxScreening("rae renter")).toEqual(a);
    expect(a.creditScore).toBeGreaterThanOrEqual(560);
    expect(a.creditScore).toBeLessThan(820);
    expect(a.summary).toMatch(/^SAMPLE DATA/);
  });
});

describe("verifyStripeSignature", () => {
  it("accepts a valid signature and rejects tampering or old timestamps", async () => {
    const { createHmac } = await import("node:crypto");
    const t = 1_800_000_000;
    const sig = createHmac("sha256", "whsec").update(`${t}.{"a":1}`).digest("hex");
    expect(verifyStripeSignature('{"a":1}', `t=${t},v1=${sig}`, "whsec", t)).toBe(true);
    expect(verifyStripeSignature('{"a":2}', `t=${t},v1=${sig}`, "whsec", t)).toBe(false);
    expect(verifyStripeSignature('{"a":1}', `t=${t},v1=${sig}`, "whsec", t + 1000)).toBe(false);
  });
});
