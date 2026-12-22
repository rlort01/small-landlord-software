import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, EmptyState, PageHeader, Table, Td } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { openStripeDashboard } from "@/lib/actions/payouts";
import { shortDate } from "@/lib/format";

const STATUS: Record<string, { label: string; tone: "zinc" | "green" | "amber" | "red" }> = {
  warning_needs_response: { label: "Inquiry: respond", tone: "amber" },
  needs_response: { label: "Respond now", tone: "amber" },
  warning_under_review: { label: "Under review", tone: "zinc" },
  under_review: { label: "Under review", tone: "zinc" },
  won: { label: "Won", tone: "green" },
  warning_closed: { label: "Closed", tone: "zinc" },
  lost: { label: "Lost (returned)", tone: "red" },
  prevented: { label: "Prevented", tone: "green" },
};

const REASONS: Record<string, string> = {
  fraudulent: "Tenant says they didn't authorize it",
  unrecognized: "Tenant doesn't recognize it",
  duplicate: "Tenant says it was charged twice",
  subscription_canceled: "Tenant says they canceled",
  product_not_received: "Tenant says the service wasn't provided",
  credit_not_processed: "Tenant says a refund wasn't given",
  bank_cannot_process: "Bank couldn't process it",
  debit_not_authorized: "Bank says the debit wasn't authorized",
  general: "General dispute",
};

export default function DisputesPage() {
  return (
    <>
      <PageHeader
        title="Disputes & returns"
        description="When a tenant's bank or card company disputes or returns a rent payment, it shows here. The amount comes out of that owner's Stripe balance."
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Rent disputes" className="lg:col-span-2">
          <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><DisputeList /></Suspense>
        </Card>
        <Card title="What to do">
          <ol className="list-decimal space-y-2 pl-4 text-sm text-zinc-700 dark:text-zinc-300">
            <li><strong>Talk to the tenant first.</strong> Many disputes are a mistake or a bank error. If they agree the payment was right, ask them to withdraw it with their bank.</li>
            <li><strong>Card disputes and bank inquiries:</strong> click Respond in Stripe before the deadline and upload the signed lease, the rent ledger and any messages showing the tenant owed and paid this rent.</li>
            <li><strong>Bank (ACH) returns are final.</strong> If the tenant&apos;s bank returned the payment, it can&apos;t be contested. SkipPM puts the amount back on the tenant&apos;s balance so you can collect it again, and late fees follow your lease.</li>
            <li>Stripe charges its dispute fee to the owner&apos;s account. Keep a positive Stripe balance so returns don&apos;t delay payouts.</li>
          </ol>
        </Card>
      </div>
    </>
  );
}

async function DisputeList() {
  const { supabase, workspace } = await requireWorkspace();
  const { data, error } = await supabase
    .from("rent_disputes")
    .select("id, entity_id, amount_cents, reason, status, evidence_due_by, created_at, entities(name), payments(method, tenants(first_name, last_name))")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  return (
    <Table head={["Date", "Owner", "Tenant", "Amount", "Reason", "Status", ""]} empty={!rows.length && <EmptyState>No disputes. Good news.</EmptyState>}>
      {rows.map((d) => {
        const owner = d.entities as unknown as { name: string } | null;
        const payment = d.payments as unknown as { method: string; tenants: { first_name: string; last_name: string } | null } | null;
        const status = STATUS[d.status] ?? { label: d.status, tone: "zinc" as const };
        const open = d.status === "needs_response" || d.status === "warning_needs_response";
        return (
          <tr key={d.id}>
            <Td>{shortDate(d.created_at, workspace.time_zone)}</Td>
            <Td>{owner?.name ?? "—"}</Td>
            <Td>{payment?.tenants ? `${payment.tenants.first_name} ${payment.tenants.last_name}` : "—"}</Td>
            <Td>${(Number(d.amount_cents) / 100).toFixed(2)}{payment?.method === "ach" ? " (bank)" : ""}</Td>
            <Td>{d.reason ? REASONS[d.reason] ?? d.reason : "—"}</Td>
            <Td>
              <Badge tone={status.tone}>{status.label}</Badge>
              {open && d.evidence_due_by && (
                <p className="mt-1 text-xs text-zinc-500">Respond by {shortDate(d.evidence_due_by)}</p>
              )}
            </Td>
            <Td className="text-right">
              {d.entity_id && (
                <ActionForm action={openStripeDashboard} submitLabel={open ? "Respond in Stripe" : "View in Stripe"} className="space-y-1">
                  <input type="hidden" name="entity_id" value={d.entity_id} />
                </ActionForm>
              )}
            </Td>
          </tr>
        );
      })}
    </Table>
  );
}
