import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyStripeSignature } from "@/lib/integrations/stripe";
import { settleScreening } from "@/lib/screening-orders";
import { getSetupIntent } from "@/lib/integrations/stripe-connect";
import { money } from "@/lib/format";
import { notifyOwners } from "@/lib/notify";
import { failAutopay, settleRent } from "@/lib/rent-settlement";
import { PLAN_DOOR_LIMITS } from "@/lib/plans";
import { reportError } from "@/lib/report-error";
import { postPayout, undoPayout, type StripePayout } from "@/lib/stripe-payouts";
import { connectAccountReady, type ConnectAccount } from "@/lib/integrations/stripe-connect-status";

type Obj = Record<string, unknown> & { id: string; metadata?: Record<string, string> };

const STATUS: Record<string, string> = {
  trialing: "trialing", active: "active", past_due: "past_due", unpaid: "unpaid",
  canceled: "canceled", incomplete: "incomplete", incomplete_expired: "canceled", paused: "unpaid",
};

/**
 * Stripe events: rent payments (bank and card), paid screenings, owner
 * subscriptions, owners' connected accounts and rent disputes. Rent is charged
 * on owners' connected accounts, so its events (checkout, account.updated,
 * charge.dispute.*, charge.refunded, payment_intent.*, payout.*) come from a separate Connect endpoint in Stripe with its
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
  try {
    await handleEvent(createAdminClient(), event.type, obj, event.account ?? null);
  } catch (e) {
    // A 500 makes Stripe deliver the event again later.
    const message = e instanceof Error ? e.message : String(e);
    await reportError(`stripe webhook ${event.type}`, message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}

type Db = ReturnType<typeof createAdminClient>;

/** Runs a database write and throws if it failed, so Stripe tries again. */
async function must(write: PromiseLike<{ error: { message: string } | null }>) {
  const { error } = await write;
  if (error) throw new Error(error.message);
}

async function handleEvent(db: Db, type: string, obj: Obj, account: string | null) {
  switch (type) {
    case "checkout.session.completed": {
      if (obj.metadata?.screening_id) {
        if (obj.payment_status === "paid") {
          const err = await settleScreening(db, obj.metadata.screening_id, String(obj.payment_intent ?? obj.id), obj.livemode === true);
          if (err) throw new Error(err);
        }
      } else if (obj.metadata?.autopay_id) {
        if (account) await activateAutopay(db, obj.metadata.autopay_id, String(obj.setup_intent), account);
      } else if (obj.metadata?.payment_id && obj.payment_status === "paid") {
        await settleRent(db, obj.metadata.payment_id, String(obj.payment_intent ?? obj.id));
      } else if (obj.metadata?.payment_id) {
        // Bank (ACH) payment authorized; the money arrives in a few business days.
        await must(db.from("payments").update({ status: "processing" }).eq("id", obj.metadata.payment_id).eq("status", "pending"));
      } else if (obj.mode === "subscription" && obj.metadata?.workspace_id) {
        await must(db.from("workspaces").update({
          plan: obj.metadata.plan, billing_interval: obj.metadata.interval === "year" ? "year" : "month",
          subscription_status: "active", stripe_customer_id: String(obj.customer), stripe_subscription_id: String(obj.subscription),
          cancel_at_period_end: false,
          // A real (not test) subscription ends test mode for good: no more simulated payments or plan changes.
          ...(obj.livemode === true ? { billing_mode: "live" } : {}),
        }).eq("id", obj.metadata.workspace_id));
      }
      break;
    }
    case "checkout.session.async_payment_succeeded": {
      if (obj.metadata?.payment_id) await settleRent(db, obj.metadata.payment_id, String(obj.payment_intent ?? obj.id));
      break;
    }
    case "checkout.session.expired":
    case "checkout.session.async_payment_failed": {
      if (obj.metadata?.screening_id) {
        await must(db.from("screening_requests").update({ charge_status: "unpaid", stripe_checkout_id: null })
          .eq("id", obj.metadata.screening_id).eq("charge_status", "pending"));
      }
      if (obj.metadata?.autopay_id) {
        await must(db.from("autopay_enrollments").update({ status: "canceled", canceled_at: new Date().toISOString() })
          .eq("id", obj.metadata.autopay_id).eq("status", "pending"));
      }
      if (obj.metadata?.payment_id) {
        const failed = type === "checkout.session.async_payment_failed";
        await must(db.rpc("fail_payment", {
          p_payment_id: obj.metadata.payment_id,
          p_reason: failed ? "The bank payment didn't go through" : type,
          p_status: failed ? "failed" : "canceled",
        }));
      }
      break;
    }
    // Payments made through checkout are handled above. A declined card there can be tried again, so only autopay counts here.
    case "payment_intent.succeeded": {
      if (obj.metadata?.autopay && obj.metadata.payment_id) await settleRent(db, obj.metadata.payment_id, obj.id);
      break;
    }
    case "payment_intent.payment_failed": {
      if (obj.metadata?.autopay && obj.metadata.payment_id) {
        const reason = (obj.last_payment_error as { message?: string } | null)?.message ?? "The payment didn't go through";
        await failAutopay(db, obj.metadata.payment_id, reason);
      }
      break;
    }
    case "account.updated": {
      // An owner's connected account: rent can be paid into it once transfers and payouts are on.
      const updated = obj as unknown as ConnectAccount;
      await must(db.from("entities").update({ stripe_payouts_ready: connectAccountReady(updated) }).eq("stripe_account_id", updated.id));
      break;
    }
    case "payout.paid": {
      if (account) await postPayout(db, obj as unknown as StripePayout, account);
      break;
    }
    case "payout.failed": {
      if (account) await undoPayout(db, obj as unknown as StripePayout, account);
      break;
    }
    case "charge.refunded": {
      if (account) await recordRefund(db, obj);
      break;
    }
    case "charge.dispute.created":
    case "charge.dispute.updated":
    case "charge.dispute.closed": {
      await recordDispute(db, obj, account);
      break;
    }
    case "customer.subscription.updated": {
      const items = (obj.items as { data?: { current_period_end?: number }[] } | undefined)?.data ?? [];
      const periodEnd = (obj.current_period_end as number | undefined) ?? items[0]?.current_period_end;
      await must(db.from("workspaces").update({
        subscription_status: STATUS[String(obj.status)] ?? "active",
        current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
        cancel_at_period_end: obj.cancel_at_period_end === true || Boolean(obj.cancel_at),
        ...(obj.metadata?.plan ? { plan: obj.metadata.plan } : {}),
        ...(obj.metadata?.interval ? { billing_interval: obj.metadata.interval === "year" ? "year" : "month" } : {}),
      }).eq("stripe_subscription_id", obj.id));
      break;
    }
    case "customer.subscription.deleted": {
      await endSubscription(db, obj.id);
      break;
    }
  }
}

/** A plan that ended: one door or fewer moves to the free plan, more becomes read-only until a plan is chosen. */
async function endSubscription(db: Db, subscriptionId: string) {
  const { data: w, error } = await db.from("workspaces").select("id").eq("stripe_subscription_id", subscriptionId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!w) return;
  const { count, error: countError } = await db.from("units").select("id", { count: "exact", head: true }).eq("workspace_id", w.id).is("archived_at", null);
  if (countError) throw new Error(countError.message);
  const free = (count ?? 0) <= PLAN_DOOR_LIMITS.free;
  await must(db.from("workspaces").update({
    subscription_status: free ? "active" : "canceled", ...(free ? { plan: "free" } : {}),
    stripe_subscription_id: null, current_period_end: null, cancel_at_period_end: false,
  }).eq("id", w.id));
}

/** The tenant saved a bank account or card for autopay. It replaces any autopay already on the lease. */
async function activateAutopay(db: Db, enrollmentId: string, setupIntentId: string, account: string) {
  const { data: e, error } = await db.from("autopay_enrollments").select("id, lease_id, status, stripe_account_id").eq("id", enrollmentId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!e || e.status !== "pending" || e.stripe_account_id !== account) return;
  const setup = await getSetupIntent(setupIntentId, account);
  if (setup.status !== "succeeded" || !setup.customer || !setup.payment_method) throw new Error("Autopay setup isn't finished in Stripe yet");
  await must(db.from("autopay_enrollments").update({ status: "canceled", canceled_at: new Date().toISOString() }).eq("lease_id", e.lease_id).eq("status", "active"));
  await must(db.from("autopay_enrollments").update({
    status: "active", stripe_customer_id: setup.customer, stripe_payment_method_id: setup.payment_method,
  }).eq("id", e.id));
}

/** The owner refunded rent in Stripe. A full refund puts the rent back on the tenant's balance; a partial one is theirs to record. */
async function recordRefund(db: Db, charge: Obj) {
  if (typeof charge.payment_intent !== "string") return;
  const { data: p, error } = await db.from("payments").select("id, workspace_id, lease_id").eq("provider", "stripe").eq("provider_ref", charge.payment_intent).maybeSingle();
  if (error) throw new Error(error.message);
  if (!p) return;
  if (charge.refunded === true) {
    await must(db.rpc("fail_payment", { p_payment_id: p.id, p_reason: "Refunded in Stripe", p_status: "returned" }));
    return;
  }
  const refunded = Number(charge.amount_refunded ?? 0);
  await notifyOwners(db, {
    workspace_id: p.workspace_id, kind: "rent_refund", title: `You refunded ${money(refunded)} of a rent payment`,
    body: "SkipPM can't tell what a partial refund was for, so the tenant's balance hasn't changed. Record what it was for in your books.",
    link: `/app/leases/${p.lease_id}`, dedupe_key: `refund:${charge.id}:${refunded}`,
  });
}

/**
 * A dispute or late bank return on a rent payment. The money comes out of the
 * owner's Stripe balance; we record it, tell the owner, and if the dispute is
 * lost, reverse the payment so the tenant's balance shows it as unpaid again.
 */
async function recordDispute(db: Db, d: Obj, account: string | null): Promise<void> {
  const intent = typeof d.payment_intent === "string" ? d.payment_intent : null;
  if (!intent) return;
  const { data: payment } = await db.from("payments").select("id, workspace_id, status")
    .eq("provider", "stripe").eq("provider_ref", intent).maybeSingle();
  if (!payment) return; // not a rent payment of ours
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
  if (error) throw new Error(error.message);

  if (status === "lost" && payment.status === "succeeded") {
    await must(db.rpc("fail_payment", {
      p_payment_id: payment.id, p_reason: "The tenant's bank disputed or returned this payment", p_status: "returned",
    }));
  }

  // Tell the account owners once per dispute status.
  const amount = `$${(Number(d.amount ?? 0) / 100).toFixed(2)}`;
  const title = status === "lost" ? `A ${amount} rent payment was returned`
    : status === "won" ? `You won the dispute on a ${amount} rent payment`
    : `A tenant's bank disputed a ${amount} rent payment`;
  const body = status === "lost"
    ? "The amount came out of your Stripe balance and is back on the tenant's balance."
    : status === "won" ? "The money is back in your Stripe balance."
    : "Review it and respond in your Stripe dashboard before the deadline.";
  await notifyOwners(db, { workspace_id: payment.workspace_id, kind: "rent_dispute", title, body, link: "/app/disputes", dedupe_key: `dispute:${d.id}:${status}` });
}
