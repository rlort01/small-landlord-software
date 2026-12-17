/** The parts of a Stripe connected account that say whether rent can be charged on it. */
export interface ConnectAccount {
  id: string;
  payouts_enabled?: boolean;
  charges_enabled?: boolean;
  details_submitted?: boolean;
  capabilities?: { card_payments?: string; us_bank_account_ach_payments?: string };
  requirements?: { currently_due?: string[]; disabled_reason?: string | null };
  metadata?: Record<string, string>;
}

/** Rent can be charged on an owner's account once it can take bank and card payments and pay out. */
export function connectAccountReady(a: ConnectAccount): boolean {
  return a.charges_enabled === true
    && a.payouts_enabled === true
    && a.capabilities?.us_bank_account_ach_payments === "active"
    && a.capabilities?.card_payments === "active";
}
