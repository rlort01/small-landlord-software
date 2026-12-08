import { describe, expect, it } from "vitest";
import { FORMS } from "./forms-library";
import { MERGE_FIELDS, renderTemplate } from "./template";

describe("forms library", () => {
  it("has unique keys", () => {
    expect(new Set(FORMS.map((f) => f.key)).size).toBe(FORMS.length);
  });
  it("uses only lease fields, its own fields or balance_due", () => {
    for (const f of FORMS) {
      const known = new Set<string>([...MERGE_FIELDS, "balance_due", ...f.fields.map((x) => x.name)]);
      const used = [...f.body.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((m) => m[1]);
      expect(used.filter((u) => !known.has(u)), f.key).toEqual([]);
    }
  });
  it("leaves unfilled fields visible", () => {
    expect(renderTemplate("Pay {{amount_due}} by {{pay_by}}", { amount_due: "$10" })).toBe("Pay $10 by {{pay_by}}");
  });
});
