import "server-only";
import { stripe } from "./stripe";
import { connectAccountReady, type ConnectAccount } from "./stripe-connect-status";

/**
 * Stripe Connect for rent. Each owner (entity) has a Stripe connected account
 * (Express dashboard, Stripe-hosted onboarding and identity checks). Tenants
 * pay through Stripe Checkout: bank (ACH, linked instantly with Stripe
 * Financial Connections) or card. Each payment is a destination charge, so
 * Stripe moves the rent to the owner's account and pays it out to their bank;
 * SkipPM never holds it.
 */

export { connectAccountReady, type ConnectAccount };

/** Real-estate rental management (MCC 6513). */
const MCC = "6513";

export async function createOwnerAccount(args: { entityId: string; name: string; isBusiness: boolean }) {
  const r = await stripe<{ id: string }>("accounts", {
    country: "US",
    "controller[stripe_dashboard][type]": "express",
    "controller[fees][payer]": "application",
    "controller[losses][payments]": "application",
    "controller[requirement_collection]": "stripe",
    "capabilities[transfers][requested]": true,
    business_type: args.isBusiness ? "company" : "individual",
    "company[name]": args.isBusiness ? args.name : undefined,
    "business_profile[mcc]": MCC,
    "business_profile[product_description]": "Residential rent collected through SkipPM",
    "settings[payouts][schedule][interval]": "daily",
    "metadata[entity_id]": args.entityId,
  }, "POST", { idempotencyKey: `entity-account:${args.entityId}` });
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
  });
  return r.url;
}

export async function getAccount(accountId: string) {
  return stripe<ConnectAccount>(`accounts/${encodeURIComponent(accountId)}`, {}, "GET");
}

/** One Stripe customer per tenant record, so their bank or card can be shown again next time. */
export async function createTenantCustomer(t: { id: string; name: string; email: string | null }) {
  const r = await stripe<{ id: string }>("customers", {
    name: t.name.slice(0, 120),
    email: t.email ?? undefined,
    "metadata[tenant_id]": t.id,
  }, "POST", { idempotencyKey: `tenant-customer:${t.id}` });
  return r.id;
}

/**
 * Checkout for one rent payment, paid straight to the owner's account.
 * ACH: instant bank verification through Financial Connections; settles in a
 * few business days (async webhook events). Card: the tenant's card fee stays
 * with SkipPM as the application fee to cover Stripe's card pricing.
 */
export async function rentCheckout(args: {
  paymentId: string;
  method: "ach" | "card";
  customerId: string;
  destinationAccountId: string;
  rentCents: number;
  feeCents: number;
  label: string;
  successUrl: string;
  cancelUrl: string;
}) {
  const total = args.rentCents + args.feeCents;
  return stripe<{ id: string; url: string }>("checkout/sessions", {
    mode: "payment",
    customer: args.customerId,
    client_reference_id: args.paymentId,
    "metadata[payment_id]": args.paymentId,
    "payment_intent_data[metadata][payment_id]": args.paymentId,
    "payment_intent_data[transfer_data][destination]": args.destinationAccountId,
    "payment_intent_data[application_fee_amount]": args.feeCents || undefined,
    "payment_method_types[0]": args.method === "ach" ? "us_bank_account" : "card",
    ...(args.method === "ach" ? {
      "payment_method_options[us_bank_account][verification_method]": "instant",
      "payment_method_options[us_bank_account][financial_connections][permissions][0]": "payment_method",
    } : {}),
    "line_items[0][quantity]": 1,
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": total,
    "line_items[0][price_data][product_data][name]": `Rent payment, ${args.label}`.slice(0, 250),
    "line_items[0][price_data][product_data][description]": args.feeCents ? `Includes card fee of $${(args.feeCents / 100).toFixed(2)}` : undefined,
    success_url: args.successUrl,
    cancel_url: args.cancelUrl,
  }, "POST", { idempotencyKey: `rent-checkout:${args.paymentId}` });
}
