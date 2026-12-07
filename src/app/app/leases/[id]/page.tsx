import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card, EmptyState, Field, Input, PageHeader, Select, Stat, Table, Td } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { recordPayment, syncLeaseCharges } from "@/lib/actions/leases";
import { money, shortDate, todayIso } from "@/lib/format";

export default function LeasePage({ params }: PageProps<"/app/leases/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Lease params={params} />
    </Suspense>
  );
}

const SOURCE_LABELS: Record<string, string> = {
  rent_charge: "Rent", recurring_charge: "Charge", late_fee: "Late fee", payment: "Payment",
  deposit_charge: "Deposit", deposit_applied: "Deposit applied", deposit_refund: "Deposit settlement",
  adjustment: "Adjustment", reversal: "Reversal",
};

async function Lease({ params }: { params: PageProps<"/app/leases/[id]">["params"] }) {
  const { id } = await params;
  const { supabase } = await requireWorkspace();
  const { data: lease } = await supabase
    .from("leases")
    .select(`id, status, start_date, end_date, rent_cents, rent_due_day, deposit_cents,
             units(id, label, properties(id, name)), lease_tenants(tenants(id, first_name, last_name))`)
    .eq("id", id)
    .maybeSingle();
  if (!lease) notFound();

  const [{ data: ledger }, { data: balance }] = await Promise.all([
    supabase.from("lease_ledger")
      .select("journal_entry_id, entry_date, source_type, description, charge_cents, payment_cents, balance_cents")
      .eq("lease_id", id)
      .order("entry_date")
      .order("balance_cents"),
    supabase.from("lease_balances").select("balance_due_cents, deposit_held_cents").eq("lease_id", id).maybeSingle(),
  ]);

  const unit = lease.units as unknown as { id: string; label: string; properties: { id: string; name: string } };
  const names = ((lease.lease_tenants ?? []) as unknown as { tenants: { id: string; first_name: string; last_name: string } }[])
    .map((lt) => `${lt.tenants.first_name} ${lt.tenants.last_name}`).join(", ");

  return (
    <>
      <PageHeader
        title={names || "Lease"}
        description={`${unit.properties.name} · ${unit.label} · ${shortDate(lease.start_date)} to ${lease.end_date ? shortDate(lease.end_date) : "month to month"}`}
        action={
          <div className="flex flex-wrap gap-4 text-sm">
            {((lease.lease_tenants ?? []) as unknown as { tenants: { id: string; first_name: string } }[]).map((lt) => (
              <Link key={lt.tenants.id} className="text-emerald-700 hover:underline" href={`/app/tenants/${lt.tenants.id}`}>{lt.tenants.first_name}&apos;s profile</Link>
            ))}
            <Link className="text-emerald-700 hover:underline" href={`/app/units/${unit.id}`}>Unit {unit.label}</Link>
            <Link className="text-emerald-700 hover:underline" href={`/app/properties/${unit.properties.id}`}>{unit.properties.name}</Link>
          </div>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Balance due" value={money(balance?.balance_due_cents)} />
        <Stat label="Monthly rent" value={money(lease.rent_cents)} hint={`Due on day ${lease.rent_due_day}`} />
        <Stat label="Deposit held" value={money(balance?.deposit_held_cents)} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Tenant ledger" className="lg:col-span-2">
          <Table head={["Date", "Type", "Description", "Charge", "Payment", "Balance"]}
                 empty={!ledger?.length && <EmptyState>No activity yet.</EmptyState>}>
            {(ledger ?? []).map((l, i) => (
              <tr key={`${l.journal_entry_id}-${i}`}>
                <Td>{shortDate(l.entry_date)}</Td>
                <Td>{SOURCE_LABELS[l.source_type] ?? l.source_type}</Td>
                <Td>{l.description}</Td>
                <Td className="tabular-nums">{l.charge_cents ? money(l.charge_cents) : ""}</Td>
                <Td className="tabular-nums">{l.payment_cents ? money(l.payment_cents) : ""}</Td>
                <Td className="tabular-nums font-medium">{money(l.balance_cents)}</Td>
              </tr>
            ))}
          </Table>
        </Card>
        <div className="space-y-6">
          <Card title="Record a payment">
            <ActionForm action={recordPayment} submitLabel="Record payment">
              <input type="hidden" name="lease_id" value={lease.id} />
              <Field label="Amount"><Input name="amount" required inputMode="decimal" /></Field>
              <Field label="Date"><Input name="date" type="date" required defaultValue={todayIso()} /></Field>
              <Field label="Method">
                <Select name="method" defaultValue="check">
                  <option value="check">Check or bank transfer</option>
                  <option value="cash">Cash</option>
                </Select>
              </Field>
            </ActionForm>
          </Card>
          <Card title="Rent charges">
            <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
              Rent and late fees post automatically every morning. Use this to post anything due right now.
            </p>
            <ActionForm action={syncLeaseCharges} submitLabel="Post charges due">
              <input type="hidden" name="lease_id" value={lease.id} />
            </ActionForm>
          </Card>
        </div>
      </div>
    </>
  );
}
