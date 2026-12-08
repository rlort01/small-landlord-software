import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Plaid bank connections (transactions product), called over plain HTTPS.
 * Off until PLAID_CLIENT_ID and PLAID_SECRET are set. PLAID_ENV picks
 * sandbox (default) or production. Access tokens are stored encrypted with
 * PLAID_TOKEN_KEY (or a key derived from PLAID_SECRET when that isn't set).
 */

export const plaidEnabled = () => Boolean(process.env.PLAID_CLIENT_ID && process.env.PLAID_SECRET);
export const plaidEnv = () => (process.env.PLAID_ENV === "production" ? "production" : "sandbox");

async function call<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`https://${plaidEnv()}.plaid.com${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: process.env.PLAID_CLIENT_ID, secret: process.env.PLAID_SECRET, ...body }),
    signal: AbortSignal.timeout(20_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = json as { error_code?: string; display_message?: string | null; error_message?: string };
    console.warn("plaid error", path, e.error_code);
    throw new Error(e.display_message || "The bank connection service returned an error. Please try again.");
  }
  return json as T;
}

export async function createLinkToken(userId: string) {
  const r = await call<{ link_token: string }>("/link/token/create", {
    client_name: "SkipPM",
    language: "en",
    country_codes: ["US"],
    user: { client_user_id: userId },
    products: ["transactions"],
    transactions: { days_requested: 365 },
  });
  return r.link_token;
}

/** Link token for a tenant's rent bank account: Auth only, one checking or savings account. */
export async function createPaymentLinkToken(userId: string) {
  const r = await call<{ link_token: string }>("/link/token/create", {
    client_name: "SkipPM",
    language: "en",
    country_codes: ["US"],
    user: { client_user_id: userId },
    products: ["auth"],
    account_filters: { depository: { account_subtypes: ["checking", "savings"] } },
  });
  return r.link_token;
}

/** Hands one bank account to Moov without us ever seeing the account number. */
export async function createMoovProcessorToken(accessToken: string, accountId: string) {
  const r = await call<{ processor_token: string }>("/processor/token/create", {
    access_token: accessToken, account_id: accountId, processor: "moov",
  });
  return r.processor_token;
}

export async function exchangePublicToken(publicToken: string) {
  return call<{ access_token: string; item_id: string }>("/item/public_token/exchange", { public_token: publicToken });
}

export interface PlaidAccount { account_id: string; name: string; mask: string | null; type: string; subtype: string | null }

export async function getAccounts(accessToken: string) {
  return call<{ accounts: PlaidAccount[] }>("/accounts/get", { access_token: accessToken });
}

export interface PlaidTxn {
  transaction_id: string; account_id: string; amount: number; date: string;
  name: string; merchant_name?: string | null; pending: boolean;
}

/** Pulls every change since the cursor. Plaid amounts are positive for money out. */
export async function syncTransactions(accessToken: string, cursor: string | null) {
  const added: PlaidTxn[] = [];
  const removed: string[] = [];
  let next = cursor;
  for (let page = 0; page < 20; page++) {
    const r = await call<{ added: PlaidTxn[]; modified: PlaidTxn[]; removed: { transaction_id: string }[]; next_cursor: string; has_more: boolean }>(
      "/transactions/sync", { access_token: accessToken, cursor: next ?? undefined, count: 500 },
    );
    added.push(...r.added, ...r.modified);
    removed.push(...r.removed.map((x) => x.transaction_id));
    next = r.next_cursor;
    if (!r.has_more) break;
  }
  return { added, removed, cursor: next };
}

function key() {
  const k = process.env.PLAID_TOKEN_KEY || process.env.PLAID_SECRET;
  if (!k) throw new Error("Plaid is not set up");
  return createHash("sha256").update(`skippm-plaid:${k}`).digest();
}

export function sealToken(token: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(token, "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${ct.toString("base64url")}.${c.getAuthTag().toString("base64url")}`;
}

export function openToken(sealed: string): string {
  const [v, iv, ct, tag] = sealed.split(".");
  if (v !== "v1" || !iv || !ct || !tag) throw new Error("Stored bank token is unreadable");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
}
