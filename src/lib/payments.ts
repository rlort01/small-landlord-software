/** Online rent payments: fees and which providers are switched on. */

/** Card convenience fee the tenant pays on top of rent (2.99% + $0.30, rounded up to the cent). ACH is free. */
export function cardFeeCents(amountCents: number): number {
  return Math.ceil((amountCents * 299) / 10000) + 30;
}

export type PaymentMethod = "ach" | "card";

export interface ProviderStatus {
  /** Stripe Checkout for cards (test mode during the pilot). */
  stripe: boolean;
  /**
   * Stripe Connect: rent (bank or card) goes straight to the owner's connected
   * account. Needs STRIPE_CONNECT_ENABLED=true and the service key, because
   * webhooks settle payments and only the server may set payout accounts.
   */
  connect: boolean;
}

export function providerStatus(env: Record<string, string | undefined> = process.env): ProviderStatus {
  const stripe = !!env.STRIPE_SECRET_KEY;
  return { stripe, connect: stripe && env.STRIPE_CONNECT_ENABLED === "true" && !!env.SUPABASE_SECRET_KEY };
}

/** Tenants pay on an active lease any time, and on an ended one while they still owe. */
export function canPay(lease: { status: string; balance_due_cents: number }): boolean {
  return lease.status === "active" || Number(lease.balance_due_cents) > 0;
}

/** Which provider handles a method; "sandbox" settles instantly for testing. */
export function providerFor(method: PaymentMethod, status: ProviderStatus): "sandbox" | "stripe" {
  if (status.connect) return "stripe";
  if (method === "card" && status.stripe) return "stripe";
  return "sandbox";
}

/** Stripe's bank (ACH) fee: 0.8%, at most $5, rounded up to the cent. The owner pays it unless they pass it on. */
export function achFeeCents(amountCents: number): number {
  return Math.min(Math.ceil((amountCents * 8) / 1000), 500);
}

/**
 * What the tenant is charged in total for a payment. Cards always add the
 * card fee; bank payments add Stripe's bank fee only if the owner chose to
 * pass it on to tenants.
 */
export function totalCharged(amountCents: number, method: PaymentMethod, opts: { achFeeToTenant?: boolean } = {}): { fee: number; total: number } {
  const fee = method === "card" ? cardFeeCents(amountCents) : opts.achFeeToTenant ? achFeeCents(amountCents) : 0;
  return { fee, total: amountCents + fee };
}

