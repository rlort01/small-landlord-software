/** Owner subscription pricing (from the pricing model; not final). */
import { PLAN_DOOR_LIMITS, PLAN_LABELS, type Plan } from "./plans";

export type Interval = "month" | "year";

export const PLAN_PRICES_CENTS: Record<Plan, Record<Interval, number>> = {
  solo: { month: 900, year: 9000 },
  starter: { month: 2900, year: 29000 },
  growth: { month: 5900, year: 59000 },
  portfolio: { month: 9900, year: 99000 },
};

export const PLANS = (Object.keys(PLAN_DOOR_LIMITS) as Plan[]).map((plan) => ({
  plan,
  label: PLAN_LABELS[plan],
  doors: PLAN_DOOR_LIMITS[plan],
  prices: PLAN_PRICES_CENTS[plan],
}));

export function isPlan(v: string | null): v is Plan {
  return v !== null && Object.hasOwn(PLAN_DOOR_LIMITS, v);
}

/** The smallest plan that fits a door count, or null if over the top tier. */
export function planForDoors(doors: number): Plan | null {
  return PLANS.find((p) => doors <= p.doors)?.plan ?? null;
}
