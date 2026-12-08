/** Online rent payments: fees and which providers are switched on. */

/** Card convenience fee the tenant pays on top of rent (2.99% + $0.30, rounded up to the cent). ACH is free. */
export function cardFeeCents(amountCents: number): number {
  return Math.ceil((amountCents * 299) / 10000) + 30;
}

export type PaymentMethod = "ach" | "card";

export interface ProviderStatus {
  /** Real Stripe test-mode checkout for cards. */
  stripe: boolean;
  /** Real Moov transfers for ACH (bank linked through Plaid; webhooks need the service key). */
  moov: boolean;
}

export function providerStatus(env: Record<string, string | undefined> = process.env): ProviderStatus {
  return {
    stripe: !!env.STRIPE_SECRET_KEY,
    moov: !!(env.MOOV_PUBLIC_KEY && env.MOOV_SECRET_KEY && env.MOOV_PLATFORM_ACCOUNT_ID
      && env.PLAID_CLIENT_ID && env.PLAID_SECRET && env.SUPABASE_SECRET_KEY),
  };
}

/** Which provider handles a method; "sandbox" settles instantly for testing. */
export function providerFor(method: PaymentMethod, status: ProviderStatus): "sandbox" | "stripe" | "moov" {
  if (method === "card" && status.stripe) return "stripe";
  if (method === "ach" && status.moov) return "moov";
  return "sandbox";
}

/** What the tenant is charged in total for a payment. */
export function totalCharged(amountCents: number, method: PaymentMethod): { fee: number; total: number } {
  const fee = method === "card" ? cardFeeCents(amountCents) : 0;
  return { fee, total: amountCents + fee };
}

