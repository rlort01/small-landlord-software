"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth";
import { type ActionState, FormError, handle, text } from "@/lib/forms";
import { isPlan, PLAN_PRICES_CENTS } from "@/lib/billing";
import { PLAN_LABELS } from "@/lib/plans";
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

    // Don't let someone pick a plan smaller than the doors they already have.
    const { count } = await supabase.from("units").select("id", { count: "exact", head: true }).is("archived_at", null);
    const { PLAN_DOOR_LIMITS } = await import("@/lib/plans");
    if ((count ?? 0) > PLAN_DOOR_LIMITS[plan]) {
      throw new FormError(`You have ${count} active units, more than ${PLAN_LABELS[plan]} allows. Pick a larger plan or archive units first.`);
    }

    if (!process.env.STRIPE_SECRET_KEY) {
      const { error } = await supabase.rpc("sandbox_change_plan", { p_workspace_id: workspace.id, p_plan: plan, p_interval: interval });
      if (error) throw error;
      revalidatePath("/app", "layout");
      return { ok: `Switched to ${PLAN_LABELS[plan]} (${interval}ly) in test mode. No card was charged.` };
    }

    const session = await stripe<{ url: string }>("checkout/sessions", {
      mode: "subscription",
      client_reference_id: workspace.id,
      customer_email: user.email,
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

export async function openBillingPortal(): Promise<void> {
  const { supabase, workspace } = await requireWorkspace();
  const { data } = await supabase.from("workspaces").select("stripe_customer_id").eq("id", workspace.id).single();
  if (!data?.stripe_customer_id || !process.env.STRIPE_SECRET_KEY) redirect("/app/billing");
  const session = await stripe<{ url: string }>("billing_portal/sessions", {
    customer: data.stripe_customer_id, return_url: `${appUrl()}/app/billing`,
  });
  redirect(session.url);
}
