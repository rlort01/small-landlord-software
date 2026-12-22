import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyStripeSignature } from "@/lib/integrations/stripe";
import { settleScreening } from "@/lib/screening-orders";
import { sendPaymentReceipt } from "@/lib/receipts";
import { connectAccountReady, type ConnectAccount } from "@/lib/integrations/stripe-connect-status";

type Obj = Record<string, unknown> & { id: string; metadata?: Record<string, string> };

const STATUS: Record<string, string> = {
  trialing: "trialing", active: "active", past_due: "past_due", unpaid: "past_due",
  canceled: "canceled", incomplete: "incomplete", incomplete_expired: "canceled", paused: "past_due",
};

/**
 * Stripe events: rent payments (bank and card), paid screenings, owner
 * subscriptions, owners' connected accounts and rent disputes. Rent is charged
 * on owners' connected accounts, so its events (checkout, account.updated,
 * charge.dispute.*) come from a separate Connect endpoint in Stripe with its
 * own secret, STRIPE_CONNECT_WEBHOOK_SECRET, pointed at this same URL.
 */
export async function POST(request: NextRequest) {
  const secrets = [process.env.STRIPE_WEBHOOK_SECRET, process.env.STRIPE_CONNECT_WEBHOOK_SECRET].filter((s): s is string => !!s);
  const payload = await request.text();
  const sig = request.headers.get("stripe-signature");
  if (!secrets.some((secret) => verifyStripeSignature(payload, sig, secret))) {
    return NextResponse.json({ error: "Bad signature" }, { status: 400 });
  }
  const event = JSON.parse(payload) as { type: string; account?: string; data: { object: Obj } };
  const obj = event.data.object;
  const db = createAdminClient();

  switch (event.type) {
    case "checkout.session.completed": {
      if (obj.metadata?.screening_id) {
        if (obj.payment_status === "paid") {
          const err = await settleScreening(db, obj.metadata.screening_id, String(obj.payment_intent ?? obj.id), obj.livemode === true);
          if (err) return retry(err);
        }
      } else if (obj.metadata?.payment_id && obj.payment_status === "paid") {
        const err = await settleRent(db, obj.metadata.payment_id, String(obj.payment_intent ?? obj.id));
        if (err) return retry(err);
      } else if (obj.metadata?.payment_id) {
        // Bank (ACH) payment authorized; the money arrives in a few business days.
        const { error } = await db.from("payments").update({ status: "processing" }).eq("id", obj.metadata.payment_id).eq("status", "pending");
        if (error) return retry(error.message);
      } else if (obj.mode === "subscription" && obj.metadata?.workspace_id) {
        const { error } = await db.from("workspaces").update({
          plan: obj.metadata.plan, billing_interval: obj.metadata.interval === "year" ? "year" : "month",
          subscription_status: "active", stripe_customer_id: String(obj.customer), stripe_subscription_id: String(obj.subscription),
          // A real (not test) subscription ends test mode for good: no more simulated payments or plan changes.
          ...(obj.livemode === true ? { billing_mode: "live" } : {}),
        }).eq("id", obj.metadata.workspace_id);
        if (error) return retry(error.message);
      }
      break;
    }
    case "checkout.session.async_payment_succeeded": {
      if (obj.metadata?.payment_id) {
        const err = await settleRent(db, obj.metadata.payment_id, String(obj.payment_intent ?? obj.id));
        if (err) return retry(err);
      }
      break;
    }
    case "checkout.session.expired":
    case "checkout.session.async_payment_failed": {
      if (obj.metadata?.screening_id) {
        const { error } = await db.from("screening_requests").update({ charge_status: "unpaid", stripe_checkout_id: null })
          .eq("id", obj.metadata.screening_id).eq("charge_status", "pending");
        if (error) return retry(error.message);
      }
      if (obj.metadata?.payment_id) {
        const failed = event.type === "checkout.session.async_payment_failed";
        const { error } = await db.rpc("fail_payment", {
          p_payment_id: obj.metadata.payment_id,
          p_reason: failed ? "The bank payment didn't go through" : event.type,
          p_status: failed ? "failed" : "canceled",
        });
        if (error) return retry(error.message);
      }
      break;
    }
    case "account.updated": {
      // An owner's connected account: rent can be paid into it once transfers and payouts are on.
      const account = obj as unknown as ConnectAccount;
      const { error } = await db.from("entities").update({ stripe_payouts_ready: connectAccountReady(account) }).eq("stripe_account_id", account.id);
      if (error) return retry(error.message);
      break;
    }
    case "charge.dispute.created":
    case "charge.dispute.updated":
    case "charge.dispute.closed": {
      const err = await recordDispute(db, obj, event.account ?? null);
      if (err) return retry(err);
      break;
    }
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const items = (obj.items as { data?: { current_period_end?: number }[] } | undefined)?.data ?? [];
      const periodEnd = (obj.current_period_end as number | undefined) ?? items[0]?.current_period_end;
      const update: Record<string, unknown> = {
        subscription_status: event.type.endsWith("deleted") ? "canceled" : STATUS[String(obj.status)] ?? "active",
        current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
      };
      if (obj.metadata?.plan && event.type.endsWith("updated")) update.plan = obj.metadata.plan;
      if (obj.metadata?.interval && event.type.endsWith("updated")) update.billing_interval = obj.metadata.interval === "year" ? "year" : "month";
      const { error } = await db.from("workspaces").update(update).eq("stripe_subscription_id", obj.id);
      if (error) return retry(error.message);
      break;
    }
  }
  return NextResponse.json({ received: true });
}

/** A 500 makes Stripe deliver the event again later. */
function retry(message: string) {
  console.error("stripe webhook failed", message);
  return NextResponse.json({ error: message }, { status: 500 });
}

/** Settles a rent payment once and sends the receipt the first time. */
async function settleRent(db: ReturnType<typeof createAdminClient>, paymentId: string, ref: string): Promise<string | null> {
  const { data: before } = await db.from("payments").select("status").eq("id", paymentId).maybeSingle();
  const { error } = await db.rpc("settle_payment", { p_payment_id: paymentId, p_provider_ref: ref });
  if (error) return error.message;
  if (before?.status !== "succeeded") await sendPaymentReceipt(db, paymentId);
  return null;
}

/**
 * A dispute or late bank return on a rent payment. The money comes out of the
 * owner's Stripe balance; we record it, tell the owner, and if the dispute is
 * lost, reverse the payment so the tenant's balance shows it as unpaid again.
 */
async function recordDispute(db: ReturnType<typeof createAdminClient>, d: Obj, account: string | null): Promise<string | null> {
  const intent = typeof d.payment_intent === "string" ? d.payment_intent : null;
  if (!intent) return null;
  const { data: payment } = await db.from("payments").select("id, workspace_id, status")
    .eq("provider", "stripe").eq("provider_ref", intent).maybeSingle();
  if (!payment) return null; // not a rent payment of ours
  const { data: owner } = account
    ? await db.from("entities").select("id").eq("stripe_account_id", account).maybeSingle()
    : { data: null };
  const status = String(d.status ?? "needs_response");
  const due = (d.evidence_details as { due_by?: number | null } | undefined)?.due_by;
  const { error } = await db.from("rent_disputes").upsert({
    workspace_id: payment.workspace_id,
    payment_id: payment.id,
    entity_id: owner?.id ?? null,
    stripe_dispute_id: d.id,
    amount_cents: Number(d.amount ?? 0),
    reason: d.reason ? String(d.reason) : null,
    status,
    evidence_due_by: due ? new Date(due * 1000).toISOString() : null,
    updated_at: new Date().toISOString(),
  }, { onConflict: "stripe_dispute_id" });
  if (error) return error.message;

  if (status === "lost" && payment.status === "succeeded") {
    const { error: failError } = await db.rpc("fail_payment", {
      p_payment_id: payment.id, p_reason: "The tenant's bank disputed or returned this payment", p_status: "returned",
    });
    if (failError) return failError.message;
  }

  // Tell the account owners once per dispute status.
  const { data: members } = await db.from("workspace_members").select("user_id")
    .eq("workspace_id", payment.workspace_id).eq("role", "owner");
  const amount = `$${(Number(d.amount ?? 0) / 100).toFixed(2)}`;
  const title = status === "lost" ? `A ${amount} rent payment was returned`
    : status === "won" ? `You won the dispute on a ${amount} rent payment`
    : `A tenant's bank disputed a ${amount} rent payment`;
  const body = status === "lost"
    ? "The amount came out of your Stripe balance and is back on the tenant's balance."
    : status === "won" ? "The money is back in your Stripe balance."
    : "Review it and respond in your Stripe dashboard before the deadline.";
  if (members?.length) {
    await db.from("notifications").upsert(members.map((m) => ({
      workspace_id: payment.workspace_id,
      user_id: m.user_id,
      kind: "rent_dispute",
      title,
      body,
      link: "/app/disputes",
      dedupe_key: `dispute:${d.id}:${status}`,
    })), { onConflict: "user_id,dedupe_key", ignoreDuplicates: true });
  }
  return null;
}
