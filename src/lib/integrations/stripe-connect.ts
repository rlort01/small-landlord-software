import "server-only";
import { stripe } from "./stripe";
import { connectAccountReady, type ConnectAccount } from "./stripe-connect-status";

/**
 * Stripe Connect for rent. Each owner (entity) has a Stripe connected account
 * with the Express dashboard and Stripe-hosted onboarding. Rent is a direct
 * charge on the owner's account, so the owner is the merchant:
 *
 * - Stripe takes its fees from the owner (controller.fees.payer = account).
 * - Refunds, ACH returns and disputes come out of the owner's balance, and
 *   Stripe, not SkipPM, backs unrecoverable negative balances
 *   (controller.losses.payments = stripe).
 * - The owner handles disputes and refunds in their Stripe Express dashboard.
 *
 * Tenants pay through Stripe Checkout: bank (ACH, linked instantly with Stripe
 * Financial Connections) or card. SkipPM never holds the money.
 */

export { connectAccountReady, type ConnectAccount };

/** Express accounts with account-paid fees and Stripe-backed losses need this API version or later. */
const CONNECT_VERSION = "2026-11-18.endive";

/** Real-estate rental management (MCC 6513). */
const MCC = "6513";

export async function createOwnerAccount(args: { entityId: string; name: string; isBusiness: boolean }) {
  const r = await stripe<{ id: string }>("accounts", {
    country: "US",
    "controller[stripe_dashboard][type]": "express",
    "controller[fees][payer]": "account",
    "controller[losses][payments]": "stripe",
    "controller[requirement_collection]": "stripe",
    "capabilities[card_payments][requested]": true,
    "capabilities[us_bank_account_ach_payments][requested]": true,
    business_type: args.isBusiness ? "company" : "individual",
    "company[name]": args.isBusiness ? args.name : undefined,
    "business_profile[mcc]": MCC,
    "business_profile[product_description]": "Residential rent collected through SkipPM",
    "metadata[entity_id]": args.entityId,
  }, "POST", { idempotencyKey: `entity-account:${args.entityId}`, version: CONNECT_VERSION });
  return r.id;
}

/** A one-time link to Stripe's hosted onboarding (or to finish missing details). */
export async function onboardingLink(accountId: string, returnUrl: string, refreshUrl: string) {
  const r = await stripe<{ url: string }>("account_links", {
    account: accountId,
    type: "account_onboarding",
    return_url: returnUrl,
    refresh_url: refreshUrl,
    "collection_options[fields]": "eventually_due",
  }, "POST", { version: CONNECT_VERSION });
  return r.url;
}

/** A one-time sign-in link to the owner's Stripe Express dashboard (payouts, refunds, disputes). */
export async function dashboardLink(accountId: string) {
  const r = await stripe<{ url: string }>(`accounts/${encodeURIComponent(accountId)}/login_links`, {}, "POST", { version: CONNECT_VERSION });
  return r.url;
}

export async function getAccount(accountId: string) {
  return stripe<ConnectAccount>(`accounts/${encodeURIComponent(accountId)}`, {}, "GET", { version: CONNECT_VERSION });
}

/**
 * Checkout for one rent payment, charged directly on the owner's account.
 * ACH: instant bank verification through Financial Connections; settles in a
 * few business days (async webhook events). feeCents is what the tenant pays
 * on top of rent (the card fee, or the bank fee if the owner passes it on).
 */
export async function rentCheckout(args: {
  paymentId: string;
  method: "ach" | "card";
  accountId: string;
  email: string | null;
  rentCents: number;
  feeCents: number;
  label: string;
  successUrl: string;
  cancelUrl: string;
}) {
  const fee = args.feeCents
    ? `Includes ${args.method === "card" ? "card" : "bank processing"} fee of $${(args.feeCents / 100).toFixed(2)}`
    : undefined;
  return stripe<{ id: string; url: string }>("checkout/sessions", {
    mode: "payment",
    customer_email: args.email ?? undefined,
    client_reference_id: args.paymentId,
    "metadata[payment_id]": args.paymentId,
    "payment_intent_data[metadata][payment_id]": args.paymentId,
    "payment_method_types[0]": args.method === "ach" ? "us_bank_account" : "card",
    ...(args.method === "ach" ? {
      "payment_method_options[us_bank_account][verification_method]": "instant",
      "payment_method_options[us_bank_account][financial_connections][permissions][0]": "payment_method",
    } : {}),
    "line_items[0][quantity]": 1,
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": args.rentCents + args.feeCents,
    "line_items[0][price_data][product_data][name]": `Rent payment, ${args.label}`.slice(0, 250),
    "line_items[0][price_data][product_data][description]": fee,
    success_url: args.successUrl,
    cancel_url: args.cancelUrl,
  }, "POST", { idempotencyKey: `rent-checkout:${args.paymentId}`, account: args.accountId, version: CONNECT_VERSION });
}
