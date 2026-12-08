/** Inspection checklists and labels. Pure, so it can be unit-tested and used on client or server. */

export const INSPECTION_KINDS = {
  move_in: "Move-in",
  move_out: "Move-out",
  routine: "Routine",
  annual: "Annual",
  drive_by: "Drive-by",
} as const;
export type InspectionKind = keyof typeof INSPECTION_KINDS;

export const CONDITIONS = {
  good: "Good",
  fair: "Fair",
  poor: "Poor",
  damaged: "Damaged",
  na: "N/A",
} as const;
export type Condition = keyof typeof CONDITIONS;

const ROOM = ["Walls", "Ceiling", "Floors", "Windows & screens", "Doors & locks", "Lights & outlets"];
const AREAS: Record<string, string[]> = {
  "Entry & living room": [...ROOM, "Window coverings"],
  Kitchen: ["Walls", "Floors", "Cabinets & counters", "Sink & faucet", "Refrigerator", "Stove & oven", "Dishwasher", "Microwave", "Lights & outlets"],
  Bedroom: [...ROOM, "Closet"],
  Bathroom: ["Walls", "Floors", "Toilet", "Sink & vanity", "Tub & shower", "Exhaust fan", "Mirror & fixtures"],
  "Half bath": ["Walls", "Floors", "Toilet", "Sink & vanity", "Mirror & fixtures"],
  "Laundry & utilities": ["Washer", "Dryer", "Water heater", "Heating & AC", "HVAC filter"],
  Safety: ["Smoke detectors", "Carbon monoxide detectors", "Fire extinguisher"],
  Exterior: ["Roof & gutters", "Siding & paint", "Yard & landscaping", "Driveway & walkways", "Fences & gates"],
};

export interface ChecklistItem { area: string; item: string; sort_order: number }

/**
 * The default room-by-room checklist. Uses the unit's bedroom and bathroom
 * counts (a .5 bath adds a half bath). A drive-by covers the outside only.
 */
export function defaultChecklist(opts: { kind: InspectionKind; bedrooms?: number | null; bathrooms?: number | null; includeExterior?: boolean }): ChecklistItem[] {
  const areas: [string, string[]][] = [];
  if (opts.kind !== "drive_by") {
    areas.push(["Entry & living room", AREAS["Entry & living room"]], ["Kitchen", AREAS.Kitchen]);
    const beds = clamp(Math.floor(Number(opts.bedrooms ?? 1)), 0, 8);
    for (let i = 1; i <= beds; i++) areas.push([beds === 1 ? "Bedroom" : `Bedroom ${i}`, AREAS.Bedroom]);
    const baths = clamp(Number(opts.bathrooms ?? 1), 0, 8);
    const full = Math.floor(baths);
    for (let i = 1; i <= full; i++) areas.push([full === 1 ? "Bathroom" : `Bathroom ${i}`, AREAS.Bathroom]);
    if (baths - full >= 0.5) areas.push(["Half bath", AREAS["Half bath"]]);
    areas.push(["Laundry & utilities", AREAS["Laundry & utilities"]], ["Safety", AREAS.Safety]);
  }
  if (opts.kind === "drive_by" || opts.includeExterior) areas.push(["Exterior", AREAS.Exterior]);
  let n = 0;
  return areas.flatMap(([area, items]) => items.map((item) => ({ area, item, sort_order: (n += 10) })));
}

function clamp(n: number, lo: number, hi: number) {
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
}

/** Counts for a progress bar and the report summary. */
export function summarize(items: { condition: string | null }[]) {
  const done = items.filter((i) => i.condition).length;
  const issues = items.filter((i) => i.condition === "poor" || i.condition === "damaged").length;
  return { total: items.length, done, issues };
}
