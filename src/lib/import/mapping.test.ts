import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import { guessMapping, normalizeRows, splitAddress, summarize, TEMPLATE_CSV, toCents, toIsoDate } from "./mapping";

describe("parseCsv", () => {
  it("handles quotes, commas, CRLF and a BOM", () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n')).toEqual([["a", "b"], ["x, y", 'say "hi"']]);
  });
  it("reads semicolon files", () => {
    expect(parseCsv("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("value parsing", () => {
  it("parses money", () => {
    expect(toCents("$1,250.50")).toBe(125050);
    expect(toCents("(50)")).toBe(-5000);
    expect(toCents("")).toBeNull();
    expect(toCents("abc")).toBeNull();
  });
  it("parses dates", () => {
    expect(toIsoDate("2027-01-31")).toBe("2027-01-31");
    expect(toIsoDate("1/5/2027")).toBe("2027-01-05");
    expect(toIsoDate("01/05/27")).toBe("2027-01-05");
    expect(toIsoDate("Jan 5, 2027")).toBe("2027-01-05");
    expect(toIsoDate("2/30/2027")).toBeNull();
  });
  it("splits a one-line address", () => {
    expect(splitAddress("123 Main St, Apt 2, Springfield, Illinois 62701")).toEqual({
      line1: "123 Main St", unit: "2", city: "Springfield", state: "IL", postalCode: "62701",
    });
  });
});

describe("guessMapping", () => {
  it("maps typical export headers", () => {
    const m = guessMapping(["Property Name", "Address", "Unit #", "City", "State", "Zip Code", "Tenant Name", "Email", "Rent Amount", "Lease Start Date", "Lease End Date", "Notes"]);
    expect(m).toEqual(["property_name", "address_line1", "unit", "city", "state", "postal_code", "tenant_name", "email", "rent", "lease_start", "lease_end", null]);
  });
});

describe("normalizeRows", () => {
  it("reads the template", () => {
    const [header, ...rows] = parseCsv(TEMPLATE_CSV);
    const out = normalizeRows(rows, guessMapping(header));
    expect(out.every((r) => r.errors.length === 0)).toBe(true);
    expect(out[0].lease).toMatchObject({ rentCents: 125000, startDate: "2025-08-01", depositCents: 125000, dueDay: 1 });
    expect(out[1].tenant).toBeNull();
    expect(out[1].marketRentCents).toBe(130000);
    expect(out[2].lease).toMatchObject({ endDate: null, dueDay: 5, balanceCents: 15000 });
    expect(summarize(out)).toEqual({ properties: 2, units: 3, tenants: 2, leases: 2, skipped: 0 });
  });
  it("flags missing data and splits names and units", () => {
    const out = normalizeRows(
      [["9 Pine Rd Unit 4", "Austin", "Texas", "78701", "Rivera, Sam & Alex Kim", "", "1/1/2026"],
       ["", "Austin", "ZZ", "787", "", "", ""]],
      ["address_line1", "city", "state", "postal_code", "tenant_name", "rent", "lease_start"],
    );
    expect(out[0].unit).toBe("4");
    expect(out[0].address.line1).toBe("9 Pine Rd");
    expect(out[0].tenant).toMatchObject({ firstName: "Sam", lastName: "Rivera" });
    expect(out[0].errors).toEqual(["Tenant has no monthly rent"]);
    expect(out[0].warnings[0]).toMatch(/first tenant/);
    expect(out[1].errors).toEqual(["Missing street address", 'Unknown state "ZZ"', `ZIP "787" isn't 5 digits`]);
  });
});
