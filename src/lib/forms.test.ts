import { describe, expect, it } from "vitest";
import { FormError, dollars, integer, isoDate, handle, roomCount } from "./forms";

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

describe("form parsing", () => {
  it("parses dollars into cents", () => {
    expect(dollars(fd({ rent: "$1,500" }), "rent")).toBe(150000);
    expect(dollars(fd({ rent: "1500.5" }), "rent")).toBe(150050);
    expect(dollars(fd({ rent: "0.07" }), "rent")).toBe(7);
    expect(dollars(fd({ deposit: "0" }), "deposit", { allowZero: true })).toBe(0);
    expect(() => dollars(fd({ rent: "0" }), "rent")).toThrow(FormError);
    expect(() => dollars(fd({ rent: "1.234" }), "rent")).toThrow(FormError);
    expect(() => dollars(fd({ rent: "-5" }), "rent")).toThrow(FormError);
    expect(dollars(fd({}), "rent")).toBeNull();
  });
  it("validates integers and dates", () => {
    expect(integer(fd({ due_day: "5" }), "due_day", 1, 28)).toBe(5);
    expect(() => integer(fd({ due_day: "31" }), "due_day", 1, 28)).toThrow(/between 1 and 28/);
    expect(isoDate(fd({ start: "2026-02-01" }), "start")).toBe("2026-02-01");
    expect(() => isoDate(fd({ start: "02/01/2026" }), "start")).toThrow(FormError);
    expect(() => isoDate(fd({ start: "2026-02-30" }), "start")).toThrow(FormError);
    expect(roomCount(fd({ bathrooms: "1.5" }), "bathrooms")).toBe(1.5);
    expect(() => roomCount(fd({ bathrooms: "two" }), "bathrooms")).toThrow(FormError);
  });
  it("turns errors into friendly messages", async () => {
    expect(await handle(async () => { throw new FormError("Rent is required"); })).toEqual({ error: "Rent is required" });
    expect(await handle(async () => { throw new Error('duplicate key value violates unique constraint "leases_one_active_per_unit"'); }))
      .toEqual({ error: "That unit already has an active lease. End it before starting a new one." });
  });
  it("reads database errors, which are plain objects", async () => {
    expect(await handle(async () => { throw { message: "Door limit reached for the solo plan (3 doors)", code: "P0001" }; }))
      .toEqual({ error: "Door limit reached for the solo plan (3 doors). Upgrade your plan to add more units." });
    expect(await handle(async () => { throw new Error("Posting failed: Books for this entity are closed through 2026-11-30; post on a later date"); }))
      .toEqual({ error: "The books are closed through 2026-11-30. Use a later date." });
  });
});
