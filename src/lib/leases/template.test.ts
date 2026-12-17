import { describe, expect, it } from "vitest";
import { categoryLabel, customFields, fieldLabel, isTemplateCategory, renderTemplate } from "./template";

describe("renderTemplate", () => {
  it("fills known fields and leaves unknown ones visible", () => {
    expect(renderTemplate("Hi {{ tenant_names }}, rent {{rent}} {{nope}}", { tenant_names: "Rae", rent: "$1,500" }))
      .toBe("Hi Rae, rent $1,500 {{nope}}");
  });
  it("fills the owner's own fields, digits included", () => {
    expect(renderTemplate("Move out by {{move_out_date}} ({{line2}})", { move_out_date: "Jan 31", line2: "x" }))
      .toBe("Move out by Jan 31 (x)");
  });
});

describe("customFields", () => {
  it("lists only fields that don't come from the lease, once each, in order", () => {
    expect(customFields("{{tenant_names}} {{ pay_by }} {{reason}} {{pay_by}} {{rent}} {{balance_due}}")).toEqual(["pay_by", "reason"]);
  });
  it("ignores malformed placeholders", () => {
    expect(customFields("{{Bad Field}} {{ok_1}} {x}")).toEqual(["ok_1"]);
  });
});

describe("labels", () => {
  it("turns field names into labels", () => expect(fieldLabel("pay_by_date")).toBe("Pay by date"));
  it("knows template categories", () => {
    expect(isTemplateCategory("termination")).toBe(true);
    expect(isTemplateCategory("bogus")).toBe(false);
    expect(categoryLabel("termination")).toBe("Termination / non-renewal");
  });
});
