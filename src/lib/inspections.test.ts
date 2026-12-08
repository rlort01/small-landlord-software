import { describe, expect, it } from "vitest";
import { defaultChecklist, summarize } from "./inspections";

const areas = (list: { area: string }[]) => [...new Set(list.map((i) => i.area))];

describe("inspection checklist", () => {
  it("builds rooms from beds and baths", () => {
    const a = areas(defaultChecklist({ kind: "move_in", bedrooms: 2, bathrooms: 1.5 }));
    expect(a).toEqual(["Entry & living room", "Kitchen", "Bedroom 1", "Bedroom 2", "Bathroom", "Half bath", "Laundry & utilities", "Safety"]);
  });
  it("adds the exterior for whole-property inspections", () => {
    expect(areas(defaultChecklist({ kind: "routine", bedrooms: 1, bathrooms: 1, includeExterior: true }))).toContain("Exterior");
  });
  it("covers only the outside on a drive-by", () => {
    expect(areas(defaultChecklist({ kind: "drive_by", bedrooms: 3, bathrooms: 2 }))).toEqual(["Exterior"]);
  });
  it("defaults to one bedroom and bath when counts are missing, and orders items", () => {
    const list = defaultChecklist({ kind: "move_out" });
    expect(areas(list)).toContain("Bedroom");
    expect(areas(list)).toContain("Bathroom");
    const orders = list.map((i) => i.sort_order);
    expect([...orders].sort((x, y) => x - y)).toEqual(orders);
  });
  it("summarizes progress and issues", () => {
    expect(summarize([{ condition: "good" }, { condition: "damaged" }, { condition: null }, { condition: "poor" }]))
      .toEqual({ total: 4, done: 3, issues: 2 });
  });
});
