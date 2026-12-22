import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { autopayDueDate } from "@/lib/autopay";
import { money, todayIso } from "@/lib/format";
import { StripeError } from "@/lib/integrations/stripe";
import { chargeSavedMethod, findRentIntent } from "@/lib/integrations/stripe-connect";
import { notifyOwners, saveNotices } from "@/lib/notify";
import { type PaymentMethod, totalCharged } from "@/lib/payments";
import { failAutopay, settleRent } from "@/lib/rent-settlement";

interface Enrollment {
  id: string;
  workspace_id: string;
  lease_id: string;
  tenant_id: string;
  method: PaymentMethod;
  provider: "sandbox" | "stripe";
  max_cents: number;
  consented_at: string;
  stripe_account_id: string | null;
  stripe_customer_id: string | null;
  stripe_payment_method_id: string | null;
  tenants: { user_id: string | null };
  leases: {
    status: string;
    rent_due_day: number;
    units: { label: string; properties: { name: string; entities: { stripe_account_id: string | null; stripe_payouts_ready: boolean; ach_fee_to_tenant: boolean } } };
  };
}

export type AutopayOutcome = "charged" | "failed" | "over_limit" | "stopped" | "nothing_due";
export interface AutopayResult { leaseId: string; outcome?: AutopayOutcome; error?: string }

/** Charges every active autopay whose rent is due. Runs after the day's charges are posted. */
export async function runAutopay(db: SupabaseClient, now = new Date()): Promise<AutopayResult[]> {
  const results: AutopayResult[] = [];
  const page = 500;
  for (let after = ""; ;) {
    let q = db.from("autopay_enrollments").select(`id, workspace_id, lease_id, tenant_id, method, provider, max_cents, consented_at,
      stripe_account_id, stripe_customer_id, stripe_payment_method_id, tenants!inner(user_id),
      leases!inner(status, rent_due_day,
        units!inner(label, properties!inner(name, entities!inner(stripe_account_id, stripe_payouts_ready, ach_fee_to_tenant))))`)
      .eq("status", "active").order("id").limit(page);
    // By id, not by offset: a charge that fails can turn an autopay off while this runs.
    if (after) q = q.gt("id", after);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as unknown as Enrollment[];
    for (const e of rows) {
      try {
        results.push({ leaseId: e.lease_id, outcome: await charge(db, e, now) });
      } catch (err) {
        results.push({ leaseId: e.lease_id, error: err instanceof Error ? err.message : String(err) });
      }
    }
    if (rows.length < page) return results;
    after = rows[rows.length - 1].id;
  }
}

async function charge(db: SupabaseClient, e: Enrollment, now: Date): Promise<AutopayOutcome> {
  const { data: account, error: accountError } = await db.from("workspaces").select("time_zone, billing_mode").eq("id", e.workspace_id).single();
  if (accountError) throw new Error(accountError.message);
  const zone = account.time_zone as string;
  const due = autopayDueDate(todayIso(zone, now), e.leases.rent_due_day, todayIso(zone, new Date(e.consented_at)));
  if (e.leases.status !== "active" || !due) return "nothing_due";
  const property = e.leases.units.properties;
  const owner = property.entities;
  const where = `${property.name} ${e.leases.units.label}`;

  // The saved bank account or card only works with the setup it was saved under.
  const usable = e.provider === "stripe"
    ? owner.stripe_payouts_ready && owner.stripe_account_id === e.stripe_account_id && e.stripe_customer_id && e.stripe_payment_method_id
    : account.billing_mode === "sandbox" && !owner.stripe_payouts_ready;
  if (!usable) {
    const { error } = await db.from("autopay_enrollments").update({ status: "canceled", canceled_at: now.toISOString(), last_error: "Payment setup changed" }).eq("id", e.id);
    if (error) throw new Error(error.message);
    if (e.tenants.user_id) {
      await saveNotices(db, [{
        workspace_id: e.workspace_id, user_id: e.tenants.user_id, kind: "autopay_failed", title: "Autopay is off. Please set it up again",
        body: `Your landlord's payment setup for ${where} changed, so rent was not paid automatically.`, link: "/portal/pay", dedupe_key: `autopay-off:${e.id}`,
      }]);
    }
    return "stopped";
  }

  const key = `autopay:${e.lease_id}:${due}`;
  const { data: earlier, error: earlierError } = await db.from("payments").select("id, status, provider_ref, amount_cents, fee_cents").eq("autopay_key", key).maybeSingle();
  if (earlierError) throw new Error(earlierError.message);
  // Already tried this month, unless we never heard back from Stripe.
  if (earlier && (earlier.status !== "processing" || earlier.provider_ref || e.provider !== "stripe")) return "nothing_due";

  let payment = earlier && { id: earlier.id as string, total: Number(earlier.amount_cents) + Number(earlier.fee_cents) };
  if (!payment) {
    const [{ data: balance, error: balanceError }, { data: clearing, error: clearingError }] = await Promise.all([
      db.from("lease_balances").select("balance_due_cents").eq("lease_id", e.lease_id).single(),
      db.from("payments").select("amount_cents").eq("lease_id", e.lease_id).eq("status", "processing"),
    ]);
    if (balanceError) throw new Error(balanceError.message);
    if (clearingError) throw new Error(clearingError.message);
    const amount = Number(balance.balance_due_cents) - clearing.reduce((s, p) => s + Number(p.amount_cents), 0);
    if (amount <= 0) return "nothing_due";
    const { fee, total } = totalCharged(amount, e.method, { achFeeToTenant: e.provider === "stripe" && owner.ach_fee_to_tenant });
    if (total > Number(e.max_cents)) {
      const notice = { workspace_id: e.workspace_id, kind: "autopay_failed", dedupe_key: `autopay-over:${key}` };
      if (e.tenants.user_id) {
        await saveNotices(db, [{
          ...notice, user_id: e.tenants.user_id, title: `Autopay didn't run: ${money(total)} is over your limit`,
          body: `Your limit for ${where} is ${money(e.max_cents)}. Please pay in your portal, or set autopay up again with a higher limit.`, link: "/portal/pay",
        }]);
      }
      await notifyOwners(db, { ...notice, title: `Autopay didn't run for ${where}`, body: `The balance of ${money(total)} is over the limit the tenant set.`, link: `/app/leases/${e.lease_id}` });
      return "over_limit";
    }
    // Recorded before charging. The unique key means two runs can never both charge.
    const { data: created, error } = await db.from("payments").insert({
      workspace_id: e.workspace_id, lease_id: e.lease_id, tenant_id: e.tenant_id, amount_cents: amount, fee_cents: fee,
      method: e.method, provider: e.provider, status: "processing", autopay_key: key,
    }).select("id").single();
    if (error) throw new Error(error.message);
    payment = { id: created.id as string, total };
  }

  if (e.provider === "sandbox") {
    await settleRent(db, payment.id, null);
    return "charged";
  }

  const accountId = e.stripe_account_id!;
  const customerId = e.stripe_customer_id!;
  let intent;
  try {
    intent = (earlier && await findRentIntent(payment.id, customerId, accountId))
      ?? await chargeSavedMethod({ paymentId: payment.id, method: e.method, accountId, customerId, paymentMethodId: e.stripe_payment_method_id!, totalCents: payment.total, label: where });
  } catch (err) {
    // Only a clear no is a failure. Otherwise the charge may exist, so the next run looks for it first.
    if (!(err instanceof StripeError) || !err.definitive) throw err;
    await failAutopay(db, payment.id, err.message);
    return "failed";
  }
  if (intent.status !== "succeeded" && intent.status !== "processing") {
    await failAutopay(db, payment.id, "The bank or card asked for a step only the tenant can do");
    return "failed";
  }
  const { error: refError } = await db.from("payments").update({ provider_ref: intent.id }).eq("id", payment.id);
  if (refError) throw new Error(refError.message);
  if (intent.status === "succeeded") await settleRent(db, payment.id, intent.id);
  return "charged";
}
