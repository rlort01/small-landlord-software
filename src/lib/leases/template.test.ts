import { describe, expect, it } from "vitest";
import { DEFAULT_LEASE_TEMPLATE, MERGE_FIELDS, renderTemplate } from "./template";

describe("renderTemplate", () => {
  it("fills known fields and leaves unknown ones visible", () => {
    expect(renderTemplate("Hi {{ tenant_names }}, rent {{rent}} {{nope}}", { tenant_names: "Rae", rent: "$1,500" }))
      .toBe("Hi Rae, rent $1,500 {{nope}}");
  });
  it("uses only supported fields in the default template", () => {
    const used = [...DEFAULT_LEASE_TEMPLATE.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((m) => m[1]);
    expect(used.every((f) => (MERGE_FIELDS as readonly string[]).includes(f))).toBe(true);
  });
});
