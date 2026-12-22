import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, PageHeader } from "@/components/ui";
import { choosePlan, openBillingPortal } from "@/lib/actions/billing";
import { isWorkspaceOwner, requireWorkspace } from "@/lib/auth";
import { PLANS, isCurrent } from "@/lib/billing";
import { money, shortDate } from "@/lib/format";
import { PLAN_LABELS, type Plan } from "@/lib/plans";

const STATUS_LABELS: Record<string, string> = {
  trialing: "Free trial", active: "Active", past_due: "Payment failed", unpaid: "Unpaid", canceled: "Ended", incomplete: "Not finished",
};

export default function BillingPage({ searchParams }: PageProps<"/app/billing">) {
  return (
    <>
      <PageHeader title="Plan and billing" description="Flat pricing by door count. Bank (ACH) rent payments are free for your tenants on every plan." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Billing searchParams={searchParams} /></Suspense>
    </>
  );
}

async function Billing({ searchParams }: { searchParams: PageProps<"/app/billing">["searchParams"] }) {
  const { checkout } = await searchParams;
  const { supabase, workspace, user } = await requireWorkspace();
  const [{ data: w }, { count }, isOwner] = await Promise.all([
    supabase.from("workspaces").select("plan, billing_mode, billing_interval, subscription_status, trial_ends_at, current_period_end, cancel_at_period_end, stripe_customer_id").eq("id", workspace.id).single(),
    supabase.from("units").select("id", { count: "exact", head: true }).is("archived_at", null),
    isWorkspaceOwner(supabase, workspace.id, user.id),
  ]);
  const stripeOn = !!process.env.STRIPE_SECRET_KEY;
  const ended = !isCurrent(workspace);
  return (
    <>
      {checkout === "success" && <p role="status" className="mb-4 rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-800">Thanks! Your plan updates as soon as Stripe confirms the payment.</p>}
      {w?.billing_mode === "sandbox" && (
        <p className="mb-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Test mode. {stripeOn ? "Checkout uses Stripe test cards (4242 4242 4242 4242); nothing is charged." : "Stripe isn't connected yet, so picking a plan switches it instantly with no charge."}
        </p>
      )}
      <div className="mb-6 flex flex-wrap items-center gap-4 text-sm">
        <span>Current plan: <strong>{w && PLAN_LABELS[w.plan as Plan]}</strong>{w?.plan !== "free" && ` (${w?.billing_interval}ly)`}</span>
        <Badge tone={w?.subscription_status === "active" ? "green" : w?.subscription_status === "trialing" ? "amber" : "red"}>{STATUS_LABELS[w?.subscription_status ?? ""] ?? w?.subscription_status}</Badge>
        {w?.subscription_status === "trialing" && w.trial_ends_at && <span className="text-zinc-500">{ended ? "Trial ended" : "Trial ends"} {shortDate(w.trial_ends_at, workspace.time_zone)}</span>}
        {w?.current_period_end && w.plan !== "free" && <span className="text-zinc-500">{w.cancel_at_period_end ? "Ends, then moves to Free," : "Renews"} {shortDate(w.current_period_end, workspace.time_zone)}</span>}
        <span className="text-zinc-500">{count ?? 0} active unit{count === 1 ? "" : "s"}</span>
        {isOwner && w?.stripe_customer_id && stripeOn && (
          <form action={openBillingPortal}><button className="text-brand-700 hover:underline">Manage payment method and invoices</button></form>
        )}
      </div>
      {!isOwner && <p className="mb-4 text-sm text-zinc-500">Only owners can change the plan or payment method.</p>}
      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-5">
        {PLANS.map((p) => (
          <Card key={p.plan} title={p.label}>
            <p className="text-3xl font-semibold">{money(p.prices.month)}<span className="text-base font-normal text-zinc-500">/mo</span></p>
            <p className="text-sm text-zinc-500">{p.plan === "free" ? "No card needed" : `or ${money(p.prices.year)}/yr (2 months free)`}</p>
            <p className="mt-3 text-sm">{p.doors === 1 ? "1 door" : `Up to ${p.doors} doors`}. Every feature included.</p>
            {w?.plan === p.plan && w.subscription_status === "active" && !w.cancel_at_period_end ? <p className="mt-4 text-sm font-medium text-brand-700">Your plan</p> : isOwner && (
              <div className="mt-4 space-y-2">
                {(p.plan === "free" ? ["month"] as const : ["month", "year"] as const).map((interval) => (
                  <ActionForm key={interval} action={choosePlan} submitLabel={p.plan === "free" ? "Choose Free" : `Choose ${interval === "month" ? "monthly" : "yearly"}`} className="space-y-2">
                    <input type="hidden" name="plan" value={p.plan} />
                    <input type="hidden" name="interval" value={interval} />
                  </ActionForm>
                ))}
              </div>
            )}
          </Card>
        ))}
      </div>
      <p className="mt-6 text-xs text-zinc-500">Prices are from the draft pricing model and may change before launch.</p>
    </>
  );
}
