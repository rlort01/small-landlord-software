import { addDays, type IsoDate } from "./dates";

/** One unit on the rent roll, as the dashboard reads it. */
export interface RollRow {
  entity_id: string;
  property_id: string;
  property_name: string;
  unit_id: string;
  unit_label: string;
  lease_id: string | null;
  end_date: string | null;
  rent_cents: number | null;
  market_rent_cents: number | null;
  balance_due_cents: number;
  deposit_held_cents: number;
  is_vacant: boolean;
}

export const VIEWS = {
  all: "All units",
  occupied: "Occupied",
  vacant: "Vacant",
  owed: "Owes money",
  expiring: "Lease ends within 60 days",
} as const;
export type View = keyof typeof VIEWS;

export const EXPIRING_DAYS = 60;

export function parseView(v: unknown): View {
  return typeof v === "string" && v in VIEWS ? (v as View) : "all";
}

export function isExpiring(r: RollRow, today: IsoDate): boolean {
  return !!r.lease_id && !!r.end_date && r.end_date >= today && r.end_date <= addDays(today, EXPIRING_DAYS);
}

export function matchesView(r: RollRow, view: View, today: IsoDate): boolean {
  switch (view) {
    case "occupied": return !r.is_vacant;
    case "vacant": return r.is_vacant;
    case "owed": return Number(r.balance_due_cents) > 0;
    case "expiring": return isExpiring(r, today);
    default: return true;
  }
}

/** Portfolio-wide numbers for the KPI tiles. */
export function summarize(rows: RollRow[], today: IsoDate) {
  const occupied = rows.filter((r) => !r.is_vacant);
  const vacant = rows.filter((r) => r.is_vacant);
  return {
    doors: rows.length,
    occupied: occupied.length,
    vacant: vacant.length,
    occupancyPct: rows.length ? Math.round((occupied.length / rows.length) * 100) : null,
    monthlyRentCents: occupied.reduce((s, r) => s + Number(r.rent_cents ?? 0), 0),
    vacantMarketRentCents: vacant.reduce((s, r) => s + Number(r.market_rent_cents ?? 0), 0),
    balanceDueCents: rows.reduce((s, r) => s + Math.max(0, Number(r.balance_due_cents)), 0),
    owingCount: rows.filter((r) => Number(r.balance_due_cents) > 0).length,
    depositsHeldCents: rows.reduce((s, r) => s + Number(r.deposit_held_cents), 0),
    expiringCount: rows.filter((r) => isExpiring(r, today)).length,
  };
}
