/** The parts of a Stripe connected account that say whether rent can be paid into it. */
export interface ConnectAccount {
  id: string;
  payouts_enabled?: boolean;
  charges_enabled?: boolean;
  details_submitted?: boolean;
  capabilities?: { transfers?: string };
  requirements?: { currently_due?: string[]; disabled_reason?: string | null };
  metadata?: Record<string, string>;
}

/** Rent can go to an owner once Stripe allows transfers to them and payouts to their bank. */
export function connectAccountReady(a: ConnectAccount): boolean {
  return a.capabilities?.transfers === "active" && a.payouts_enabled === true;
}
