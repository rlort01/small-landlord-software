import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Moov: flat-fee ACH for rent. One transfer pulls from the tenant's bank
 * (ach-debit-collect) and pays the owner's bank (ach-credit-standard), so
 * SkipPM never holds the money.
 *
 * Env: MOOV_PUBLIC_KEY, MOOV_SECRET_KEY, MOOV_PLATFORM_ACCOUNT_ID (our Moov
 * account), MOOV_WEBHOOK_SECRET. Tenant banks link through Plaid (processor
 * token for Moov), so PLAID_* must be set too.
 */
const BASE = "https://api.moov.io";
const VERSION = () => process.env.MOOV_API_VERSION || "v2026.10.00";

export const moovConfigured = () =>
  Boolean(process.env.MOOV_PUBLIC_KEY && process.env.MOOV_SECRET_KEY && process.env.MOOV_PLATFORM_ACCOUNT_ID);

export class MoovError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function moov<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
  const auth = Buffer.from(`${process.env.MOOV_PUBLIC_KEY}:${process.env.MOOV_SECRET_KEY}`).toString("base64");
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
      "x-moov-version": VERSION(),
      ...(idempotencyKey ? { "X-Idempotency-Key": idempotencyKey } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (json as { error?: string; message?: string }).error ?? (json as { message?: string }).message;
    console.warn("moov error", method, path.replace(/[0-9a-f-]{36}/g, ":id"), res.status, msg);
    throw new MoovError(msg || "The bank payment service returned an error. Please try again.", res.status);
  }
  return json as T;
}

const platform = () => process.env.MOOV_PLATFORM_ACCOUNT_ID!;

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

/** A Moov account for a tenant who pays by bank. foreignID ties it back to our tenant row. */
export async function createTenantAccount(t: { id: string; firstName: string; lastName: string; email: string | null }) {
  const r = await moov<{ accountID: string }>("POST", "/accounts", {
    accountType: "individual",
    foreignID: `tenant:${t.id}`,
    profile: { individual: { name: { firstName: t.firstName, lastName: t.lastName }, ...(t.email ? { email: t.email } : {}) } },
    capabilities: ["send-funds.ach"],
  });
  return r.accountID;
}

/** Hosted Moov onboarding for an owner LLC or individual: identity checks and their payout bank. */
export async function createOwnerInvite(args: { entityId: string; name: string; isBusiness: boolean; returnURL: string; termsURL: string }) {
  return moov<{ code: string; link: string }>("POST", "/onboarding-invites", {
    capabilities: ["collect-funds.ach"],
    scopes: [
      "/accounts.read", "/bank-accounts.read", "/bank-accounts.write", "/capabilities.read",
      "/payment-methods.read", "/transfers.read", "/transfers.write",
    ],
    returnURL: args.returnURL,
    termsOfServiceURL: args.termsURL,
    prefill: args.isBusiness
      ? { accountType: "business", foreignID: `entity:${args.entityId}`, profile: { business: { legalBusinessName: args.name } } }
      : { accountType: "individual", foreignID: `entity:${args.entityId}` },
  });
}

export async function getInvite(code: string) {
  return moov<{ code: string; redeemedAccountID?: string | null; revokedOn?: string | null }>("GET", `/onboarding-invites/${encodeURIComponent(code)}`);
}

/** Links a bank account using a Plaid processor token (instant verification, no micro-deposits). */
export async function linkBankWithPlaid(accountId: string, processorToken: string) {
  return moov<{ bankAccountID: string; bankName?: string; lastFourAccountNumber?: string; status?: string }>(
    "POST", `/accounts/${accountId}/bank-accounts`, { plaid: { token: processorToken } },
  );
}

interface PaymentMethod {
  paymentMethodID: string;
  paymentMethodType: string;
  bankAccount?: { bankAccountID: string; bankName?: string; lastFourAccountNumber?: string; status?: string };
}

export async function paymentMethods(accountId: string) {
  return moov<PaymentMethod[]>("GET", `/accounts/${accountId}/payment-methods`);
}

/** The payment method of a given type on the account's verified bank, newest first. */
export async function bankMethod(accountId: string, type: "ach-debit-collect" | "ach-credit-standard") {
  const methods = await paymentMethods(accountId);
  return methods.find((m) => m.paymentMethodType === type && (!m.bankAccount?.status || m.bankAccount.status === "verified")) ?? null;
}

// ---------------------------------------------------------------------------
// Transfers
// ---------------------------------------------------------------------------

export type MoovTransferStatus = "created" | "queued" | "pending" | "completed" | "failed" | "reversed" | "canceled";

/** Pulls rent from the tenant's bank and pays the owner's bank in one transfer. */
export async function createRentTransfer(args: {
  paymentId: string;
  amountCents: number;
  sourcePaymentMethodId: string;
  destinationPaymentMethodId: string;
  description: string;
}) {
  return moov<{ transferID: string; status?: MoovTransferStatus }>(
    "POST",
    `/accounts/${platform()}/transfers`,
    {
      amount: { currency: "USD", valueDecimal: (args.amountCents / 100).toFixed(2) },
      source: { paymentMethodID: args.sourcePaymentMethodId },
      destination: { paymentMethodID: args.destinationPaymentMethodId },
      description: args.description.slice(0, 256),
      metadata: { payment_id: args.paymentId },
      options: { achDebit: { companyEntryDescription: "RENT" }, achCredit: { companyEntryDescription: "RENT" } },
    },
    `payment:${args.paymentId}`,
  );
}

export async function getTransfer(transferId: string) {
  return moov<{ transferID: string; status: MoovTransferStatus; failureReason?: string; metadata?: Record<string, string> }>(
    "GET", `/accounts/${platform()}/transfers/${encodeURIComponent(transferId)}`,
  );
}

/** What a Moov transfer status means for our payment row. */
export function paymentStatusFor(s: MoovTransferStatus): "processing" | "succeeded" | "failed" | "returned" | "canceled" {
  switch (s) {
    case "completed": return "succeeded";
    case "failed": return "failed";
    case "reversed": return "returned";
    case "canceled": return "canceled";
    default: return "processing";
  }
}

// ---------------------------------------------------------------------------
// Webhooks: HMAC-SHA512 of "timestamp|nonce|webhookID" with the webhook secret.
// ---------------------------------------------------------------------------

export function verifyMoovSignature(headers: Headers, secret: string, nowMs = Date.now()): boolean {
  const ts = headers.get("x-timestamp");
  const nonce = headers.get("x-nonce");
  const id = headers.get("x-webhook-id");
  const sig = headers.get("x-signature");
  if (!ts || !nonce || !id || !sig) return false;
  const t = Date.parse(ts);
  if (Number.isFinite(t) && Math.abs(nowMs - t) > 10 * 60_000) return false;
  const expected = createHmac("sha512", secret).update(`${ts}|${nonce}|${id}`).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(sig.toLowerCase());
  return a.length === b.length && timingSafeEqual(a, b);
}
