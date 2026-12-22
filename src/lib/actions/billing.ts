"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { isWorkspaceOwner, requireWorkspace } from "@/lib/auth";
import { type ActionState, FormError, handle, text } from "@/lib/forms";
import { type Interval, isPlan, PLAN_PRICES_CENTS } from "@/lib/billing";
import { PLAN_DOOR_LIMITS, PLAN_LABELS, type Plan } from "@/lib/plans";
import { PRODUCT_NAME } from "@/lib/config";
import { appUrl } from "@/lib/integrations/email";
import { stripe } from "@/lib/integrations/stripe";
import { createAdminClient } from "@/lib/supabase/admin";

/** Statuses where Stripe still has a subscription to change. */
const SUBSCRIBED = ["active", "trialing", "past_due", "unpaid"];

/** Picks a plan: Stripe test checkout when Stripe is set up, otherwise an instant sandbox switch. */
export async function choosePlan(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace, user } = await requireWorkspace();
    const plan = text(form, "plan");
    const interval = text(form, "interval") === "year" ? "year" : "month";
    if (!isPlan(plan)) throw new FormError("Choose a plan");
    if (!(await isWorkspaceOwner(supabase, workspace.id, user.id))) throw new FormError("Only owners can change the plan.");

    // Don't let someone pick a plan smaller than the doors they already have.
    const { count } = await supabase.from("units").select("id", { count: "exact", head: true }).is("archived_at", null);
    if ((count ?? 0) > PLAN_DOOR_LIMITS[plan]) {
      throw new FormError(`You have ${count} active units, more than ${PLAN_LABELS[plan]} allows. Pick a larger plan or archive units first.`);
    }

    if (!process.env.STRIPE_SECRET_KEY) {
      const { error } = await supabase.rpc("sandbox_change_plan", { p_workspace_id: workspace.id, p_plan: plan, p_interval: interval });
      if (error) throw error;
      revalidatePath("/app", "layout");
      return { ok: `Switched to ${PLAN_LABELS[plan]}${plan === "free" ? "" : ` (${interval}ly)`} in test mode. No card was charged.` };
    }

    const { data: billing, error: billingError } = await supabase.from("workspaces")
      .select("plan, billing_interval, subscription_status, cancel_at_period_end, stripe_customer_id, stripe_subscription_id").eq("id", workspace.id).single();
    if (billingError) throw billingError;

    const subscriptionId: string | null = SUBSCRIBED.includes(billing.subscription_status) ? billing.stripe_subscription_id : null;
    if (plan === "free") {
      const ok = await switchToFree(workspace.id, subscriptionId, billing);
      revalidatePath("/app", "layout");
      return { ok };
    }

    // Already subscribed: change that subscription. A second checkout would bill the owner twice.
    if (subscriptionId && (billing.subscription_status === "past_due" || billing.subscription_status === "unpaid")) {
      throw new FormError("Your last payment didn't go through. Update your card under \"Manage payment method and invoices\" first, then change plans.");
    }
    if (subscriptionId) {
      if (billing.plan === plan && billing.billing_interval === interval && !billing.cancel_at_period_end) throw new FormError("You're already on that plan.");
      await changeSubscription(subscriptionId, workspace.id, plan, interval);
      revalidatePath("/app", "layout");
      if (billing.plan === plan && billing.billing_interval === interval) return { ok: `You're staying on ${PLAN_LABELS[plan]}. It renews as before.` };
      return { ok: `Switching to ${PLAN_LABELS[plan]} (${interval}ly). Stripe credits the unused time on your old plan. This page updates in a moment.` };
    }

    const session = await stripe<{ url: string }>("checkout/sessions", {
      mode: "subscription",
      client_reference_id: workspace.id,
      // Stripe takes one or the other; a returning owner keeps their customer record and invoices.
      customer: billing.stripe_customer_id,
      customer_email: billing.stripe_customer_id ? undefined : user.email,
      "metadata[workspace_id]": workspace.id,
      "metadata[plan]": plan,
      "metadata[interval]": interval,
      "subscription_data[metadata][workspace_id]": workspace.id,
      "subscription_data[metadata][plan]": plan,
      "subscription_data[metadata][interval]": interval,
      "line_items[0][quantity]": 1,
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][unit_amount]": PLAN_PRICES_CENTS[plan][interval],
      "line_items[0][price_data][recurring][interval]": interval,
      "line_items[0][price_data][product_data][name]": `${PRODUCT_NAME} ${PLAN_LABELS[plan]}`,
      success_url: `${appUrl()}/app/billing?checkout=success`,
      cancel_url: `${appUrl()}/app/billing`,
    });
    redirect(session.url);
  });
}

/**
 * Moves an account to the free one-door plan. A paid plan runs to the end of
 * the time already paid for, and the webhook makes the switch then. One with a
 * failed payment has no paid time left, so it ends now.
 */
async function switchToFree(workspaceId: string, subscriptionId: string | null, billing: { plan: string; subscription_status: string; cancel_at_period_end: boolean }): Promise<string> {
  if (subscriptionId && (billing.subscription_status === "active" || billing.subscription_status === "trialing")) {
    if (billing.cancel_at_period_end) throw new FormError("You're already moving to Free when your current plan ends.");
    await stripe(`subscriptions/${subscriptionId}`, { cancel_at_period_end: true });
    const { error } = await createAdminClient().from("workspaces").update({ cancel_at_period_end: true }).eq("id", workspaceId);
    if (error) throw error;
    return "Your plan won't renew. You keep it until the time you've paid for ends, then move to Free.";
  }
  if (!subscriptionId && billing.plan === "free" && billing.subscription_status === "active") throw new FormError("You're already on that plan.");
  if (subscriptionId) await stripe(`subscriptions/${subscriptionId}`, {}, "DELETE");
  // Owners can't write billing columns themselves; the caller has checked this is an owner with one unit or none.
  const { error } = await createAdminClient().from("workspaces")
    .update({ plan: "free", subscription_status: "active", cancel_at_period_end: false, current_period_end: null, stripe_subscription_id: null }).eq("id", workspaceId);
  if (error) throw error;
  return "You're on the Free plan. There's nothing to pay.";
}

/** Moves an existing subscription to another plan or interval, billing or crediting the difference now. */
async function changeSubscription(subscriptionId: string, workspaceId: string, plan: Plan, interval: Interval) {
  const sub = await stripe<{ items: { data: { id: string }[] } }>(`subscriptions/${subscriptionId}`, {}, "GET");
  const item = sub.items.data[0];
  if (!item) throw new FormError("We couldn't find your subscription in Stripe. Please contact us.");
  // Unlike checkout, a subscription update needs an existing product.
  const product = await stripe<{ id: string }>("products", { name: `${PRODUCT_NAME} ${PLAN_LABELS[plan]}` });
  try {
    await stripe(`subscriptions/${subscriptionId}`, {
      "items[0][id]": item.id,
      "items[0][quantity]": 1,
      "items[0][price_data][currency]": "usd",
      "items[0][price_data][product]": product.id,
      "items[0][price_data][unit_amount]": PLAN_PRICES_CENTS[plan][interval],
      "items[0][price_data][recurring][interval]": interval,
      // Choosing a plan also undoes an earlier move to Free.
      cancel_at_period_end: false,
      proration_behavior: "always_invoice",
      // A declined card leaves the old plan in place.
      payment_behavior: "error_if_incomplete",
      "metadata[workspace_id]": workspaceId,
      "metadata[plan]": plan,
      "metadata[interval]": interval,
    });
  } catch (e) {
    console.error("plan change failed", e instanceof Error ? e.message : e);
    throw new FormError("Stripe couldn't make that change, so you're still on your current plan. Check your card under \"Manage payment method and invoices\" and try again.");
  }
}

export async function openBillingPortal(): Promise<void> {
  const { supabase, workspace, user } = await requireWorkspace();
  if (!(await isWorkspaceOwner(supabase, workspace.id, user.id))) redirect("/app/billing");
  const { data } = await supabase.from("workspaces").select("stripe_customer_id").eq("id", workspace.id).single();
  if (!data?.stripe_customer_id || !process.env.STRIPE_SECRET_KEY) redirect("/app/billing");
  const session = await stripe<{ url: string }>("billing_portal/sessions", {
    customer: data.stripe_customer_id, return_url: `${appUrl()}/app/billing`,
  });
  redirect(session.url);
}
