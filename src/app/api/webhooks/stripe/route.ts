import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyStripeSignature } from "@/lib/integrations/stripe";

type Obj = Record<string, unknown> & { id: string; metadata?: Record<string, string> };

const STATUS: Record<string, string> = {
  trialing: "trialing", active: "active", past_due: "past_due", unpaid: "past_due",
  canceled: "canceled", incomplete: "incomplete", incomplete_expired: "canceled", paused: "past_due",
};

/** Stripe events: rent card payments and owner subscriptions. */
export async function POST(request: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const payload = await request.text();
  if (!secret || !verifyStripeSignature(payload, request.headers.get("stripe-signature"), secret)) {
    return NextResponse.json({ error: "Bad signature" }, { status: 400 });
  }
  const event = JSON.parse(payload) as { type: string; data: { object: Obj } };
  const obj = event.data.object;
  const db = createAdminClient();

  switch (event.type) {
    case "checkout.session.completed": {
      if (obj.metadata?.payment_id && obj.payment_status === "paid") {
        const { error } = await db.rpc("settle_payment", { p_payment_id: obj.metadata.payment_id, p_provider_ref: String(obj.payment_intent ?? obj.id) });
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      } else if (obj.mode === "subscription" && obj.metadata?.workspace_id) {
        const { error } = await db.from("workspaces").update({
          plan: obj.metadata.plan, billing_interval: obj.metadata.interval === "year" ? "year" : "month",
          subscription_status: "active", stripe_customer_id: String(obj.customer), stripe_subscription_id: String(obj.subscription),
        }).eq("id", obj.metadata.workspace_id);
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      }
      break;
    }
    case "checkout.session.expired":
    case "checkout.session.async_payment_failed": {
      if (obj.metadata?.payment_id) await db.rpc("fail_payment", { p_payment_id: obj.metadata.payment_id, p_reason: event.type, p_status: "canceled" });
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
