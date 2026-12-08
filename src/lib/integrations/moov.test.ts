import { describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";

vi.mock("server-only", () => ({}));
const { paymentStatusFor, verifyMoovSignature } = await import("./moov");

describe("verifyMoovSignature", () => {
  const secret = "whsec_test";
  const ts = "2026-12-08T12:00:00Z";
  const sign = (s: string) => createHmac("sha512", s).update(`${ts}|n1|wh1`).digest("hex");
  const headers = (sig: string) => new Headers({ "x-timestamp": ts, "x-nonce": "n1", "x-webhook-id": "wh1", "x-signature": sig });
  const now = Date.parse(ts) + 1000;

  it("accepts a correct signature", () => {
    expect(verifyMoovSignature(headers(sign(secret)), secret, now)).toBe(true);
  });
  it("rejects a wrong secret, missing headers and stale timestamps", () => {
    expect(verifyMoovSignature(headers(sign("other")), secret, now)).toBe(false);
    expect(verifyMoovSignature(new Headers(), secret, now)).toBe(false);
    expect(verifyMoovSignature(headers(sign(secret)), secret, now + 3_600_000)).toBe(false);
  });
});

describe("paymentStatusFor", () => {
  it("maps Moov transfer statuses", () => {
    expect(paymentStatusFor("completed")).toBe("succeeded");
    expect(paymentStatusFor("pending")).toBe("processing");
    expect(paymentStatusFor("reversed")).toBe("returned");
    expect(paymentStatusFor("failed")).toBe("failed");
  });
});
