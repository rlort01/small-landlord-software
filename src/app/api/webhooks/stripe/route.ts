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
 * subscriptions, and owners' connected accounts. Connected-account events
 * (account.updated) come from a separate Connect endpoint in Stripe with its
 * own secret, STRIPE_CONNECT_WEBHOOK_SECRET, pointed at this same URL.
 */
export async function POST(request: NextRequest) {
  const secrets = [process.env.STRIPE_WEBHOOK_SECRET, process.env.STRIPE_CONNECT_WEBHOOK_SECRET].filter((s): s is string => !!s);
  const payload = await request.text();
  const sig = request.headers.get("stripe-signature");
  if (!secrets.some((secret) => verifyStripeSignature(payload, sig, secret))) {
    return NextResponse.json({ error: "Bad signature" }, { status: 400 });
  }
  const event = JSON.parse(payload) as { type: string; data: { object: Obj } };
  const obj = event.data.object;
  const db = createAdminClient();

  switch (event.type) {
    case "checkout.session.completed": {
      if (obj.metadata?.screening_id) {
        if (obj.payment_status === "paid") {
          const err = await settleScreening(db, obj.metadata.screening_id, String(obj.payment_intent ?? obj.id), obj.livemode === true);
          if (err) return NextResponse.json({ error: err }, { status: 500 });
        }
      } else if (obj.metadata?.payment_id && obj.payment_status === "paid") {
        const err = await settleRent(db, obj.metadata.payment_id, String(obj.payment_intent ?? obj.id));
        if (err) return NextResponse.json({ error: err }, { status: 500 });
      } else if (obj.metadata?.payment_id) {
        // Bank (ACH) payment authorized; the money arrives in a few business days.
        await db.from("payments").update({ status: "processing" }).eq("id", obj.metadata.payment_id).eq("status", "pending");
      } else if (obj.mode === "subscription" && obj.metadata?.workspace_id) {
        const { error } = await db.from("workspaces").update({
          plan: obj.metadata.plan, billing_interval: obj.metadata.interval === "year" ? "year" : "month",
          subscription_status: "active", stripe_customer_id: String(obj.customer), stripe_subscription_id: String(obj.subscription),
        }).eq("id", obj.metadata.workspace_id);
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      }
      break;
    }
    case "checkout.session.async_payment_succeeded": {
      if (obj.metadata?.payment_id) {
        const err = await settleRent(db, obj.metadata.payment_id, String(obj.payment_intent ?? obj.id));
        if (err) return NextResponse.json({ error: err }, { status: 500 });
      }
      break;
    }
    case "checkout.session.expired":
    case "checkout.session.async_payment_failed": {
      if (obj.metadata?.screening_id) {
        await db.from("screening_requests").update({ charge_status: "unpaid", stripe_checkout_id: null })
          .eq("id", obj.metadata.screening_id).eq("charge_status", "pending");
      }
      if (obj.metadata?.payment_id) {
        const failed = event.type === "checkout.session.async_payment_failed";
        await db.rpc("fail_payment", {
          p_payment_id: obj.metadata.payment_id,
          p_reason: failed ? "The bank payment didn't go through" : event.type,
          p_status: failed ? "failed" : "canceled",
        });
      }
      break;
    }
    case "account.updated": {
      // An owner's connected account: rent can be paid into it once transfers and payouts are on.
      const account = obj as unknown as ConnectAccount;
      await db.from("entities").update({ stripe_payouts_ready: connectAccountReady(account) }).eq("stripe_account_id", account.id);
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
      await db.from("workspaces").update(update).eq("stripe_subscription_id", obj.id);
      break;
    }
  }
  return NextResponse.json({ received: true });
}

/** Settles a rent payment once and sends the receipt the first time. */
async function settleRent(db: ReturnType<typeof createAdminClient>, paymentId: string, ref: string): Promise<string | null> {
  const { data: before } = await db.from("payments").select("status").eq("id", paymentId).maybeSingle();
  const { error } = await db.rpc("settle_payment", { p_payment_id: paymentId, p_provider_ref: ref });
  if (error) return error.message;
  if (before?.status !== "succeeded") await sendPaymentReceipt(db, paymentId);
  return null;
}
