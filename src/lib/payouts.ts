import type { Cents } from "./money";

/** The parts of a Stripe balance transaction the books need. */
export interface PayoutLine {
  type: string;
  amount: Cents;
  /** The payment behind it, when there is one. */
  paymentIntent: string | null;
}

const MONEY_IN = new Set(["charge", "payment"]);

/**
 * How much of a payout is rent that was waiting in "payments in transit".
 * rentByIntent has the rent (without the tenant's card fee) of each payment we
 * know. Refunds, returns and disputes take rent back out. Whatever isn't rent is
 * Stripe's fees; a charge we don't know stays in transit, where the owner sees it.
 */
export function rentInPayout(lines: PayoutLine[], rentByIntent: Map<string, Cents>): Cents {
  let rent = 0;
  for (const l of lines) {
    const known = l.paymentIntent ? rentByIntent.get(l.paymentIntent) : undefined;
    if (known !== undefined) rent += Math.sign(l.amount) * Math.min(Math.abs(l.amount), known);
    else if (MONEY_IN.has(l.type) || l.paymentIntent) rent += l.amount;
  }
  return rent;
}
