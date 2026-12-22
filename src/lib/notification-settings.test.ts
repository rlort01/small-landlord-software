import { describe, expect, it } from "vitest";
import { digest, isEmailMode, normalizePhone } from "./notification-settings";

describe("normalizePhone", () => {
  it("accepts the ways people write a US number", () => {
    for (const v of ["(617) 555-0123", "617.555.0123", "+1 617 555 0123", "16175550123"]) expect(normalizePhone(v)).toBe("+16175550123");
  });
  it("rejects anything else", () => {
    for (const v of ["", "555-0123", "+44 20 7946 0958", "117 555 0123", "617 155 0123"]) expect(normalizePhone(v)).toBeNull();
  });
});

describe("digest", () => {
  const rent = { title: "Rent is due", body: "For Oak St", link: "/portal/pay" };
  it("keeps one notification's title as the subject", () => {
    const d = digest([rent], "https://x.test");
    expect(d.subject).toBe("Rent is due");
    expect(d.text).toContain("Rent is due\nFor Oak St\nhttps://x.test/portal/pay");
    expect(d.text).toContain("https://x.test/portal/notifications");
  });
  it("combines several, and sends owners to their own settings", () => {
    const d = digest([{ title: "A", body: null, link: "/app/leases/1" }, { title: "B", body: null, link: null }], "https://x.test");
    expect(d.subject).toBe("2 updates from SkipPM");
    expect(d.text).toContain("A\nhttps://x.test/app/leases/1\n\nB");
    expect(d.text).toContain("https://x.test/app/settings");
  });
});

it("only accepts known email modes", () => {
  expect(isEmailMode("daily")).toBe(true);
  expect(isEmailMode("toString")).toBe(false);
  expect(isEmailMode(null)).toBe(false);
});
