import { US_STATES } from "./address/states";

/**
 * Places SkipPM does not serve yet (Robert, 2026-12-17): heavily regulated states,
 * DC, and the U.S. territories. Properties there can't be added, imported or moved
 * there, and new owners whose rentals are there can't finish onboarding.
 */
export const EXCLUDED_STATES = new Set([
  "CA", "NY", "NJ", "WA", "OR", "MA", "IL", "MD", "MN", "CT", "CO", "DC",
  "PR", "GU", "VI",
]);

const NAMES = new Map(US_STATES);

export function stateName(code: string): string {
  return NAMES.get(code.toUpperCase()) ?? code.toUpperCase();
}

export function isServedState(code: string): boolean {
  const c = code.toUpperCase();
  return NAMES.has(c) && !EXCLUDED_STATES.has(c);
}

/** The states an owner can pick, in name order. */
export const SERVED_STATES: [string, string][] = US_STATES.filter(([c]) => !EXCLUDED_STATES.has(c));

export function notServedMessage(code: string): string {
  return `SkipPM isn't available for rentals in ${stateName(code)} yet.`;
}
