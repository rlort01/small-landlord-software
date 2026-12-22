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
      return { ok: `Switched to ${PLAN_LABELS[plan]} (${interval}ly) in test mode. No card was charged.` };
    }

    const { data: billing, error: billingError } = await supabase.from("workspaces")
      .select("plan, billing_interval, subscription_status, stripe_customer_id, stripe_subscription_id").eq("id", workspace.id).single();
    if (billingError) throw billingError;

    // Already subscribed: change that subscription. A second checkout would bill the owner twice.
    if (billing.stripe_subscription_id && billing.subscription_status === "past_due") {
      throw new FormError("Your last payment didn't go through. Update your card under \"Manage payment method and invoices\" first, then change plans.");
    }
    if (billing.stripe_subscription_id && billing.subscription_status !== "canceled") {
      if (billing.plan === plan && billing.billing_interval === interval) throw new FormError("You're already on that plan.");
      await changeSubscription(billing.stripe_subscription_id, workspace.id, plan, interval);
      revalidatePath("/app", "layout");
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
