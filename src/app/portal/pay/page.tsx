import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card, Field, Input, PageHeader, Select } from "@/components/ui";
import { startPayment } from "@/lib/actions/portal";
import { requireTenant } from "@/lib/auth";
import { providerStatus } from "@/lib/payments";
import { TenantBankConnect } from "@/components/tenant-bank-connect";

export default function PayPage({ searchParams }: PageProps<"/portal/pay">) {
  return (
    <>
      <PageHeader title="Pay rent" description="Bank payments (ACH) are free. Cards add a 2.99% + $0.30 convenience fee." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <PayForm searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function PayForm({ searchParams }: { searchParams: PageProps<"/portal/pay">["searchParams"] }) {
  const { lease } = await searchParams;
  const { leases, tenants, supabase } = await requireTenant();
  const active = leases.filter((l) => l.status === "active");
  const selected = active.find((l) => l.lease_id === lease) ?? active[0];
  if (!selected) return <Card><p className="text-sm text-zinc-500">You have no active lease to pay.</p></Card>;
  const { stripe: stripeOn, moov: moovOn } = providerStatus();
  const bankLabel = moovOn
    ? ((await supabase.from("tenants").select("moov_bank_label").in("id", tenants.map((t) => t.id)))
        .data?.find((t) => t.moov_bank_label)?.moov_bank_label as string | undefined) ?? null
    : null;
  return (
    <Card className="max-w-lg">
      {moovOn && <TenantBankConnect current={bankLabel} />}
      {selected.payments_mode === "sandbox" && !moovOn && (
        <p className="mb-4 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Test mode: bank payments are simulated and post to your ledger right away. {stripeOn ? "Card payments open Stripe's test checkout (use card 4242 4242 4242 4242)." : "Card payments are simulated too."}
        </p>
      )}
      <ActionForm action={startPayment} submitLabel="Continue">
        <Field label="Lease">
          <Select name="lease_id" defaultValue={selected.lease_id}>
            {active.map((l) => <option key={l.lease_id} value={l.lease_id}>{l.property_name} · {l.unit_label}</option>)}
          </Select>
        </Field>
        <Field label="Amount" hint="Your current balance is filled in. You can pay more or less.">
          <Input name="amount" required inputMode="decimal" defaultValue={selected.balance_due_cents > 0 ? (selected.balance_due_cents / 100).toFixed(2) : ""} />
        </Field>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Pay with</legend>
          <label className="flex items-center gap-2 text-sm"><input type="radio" name="method" value="ach" defaultChecked /> Bank account (ACH), free, 1–3 business days</label>
          <label className="flex items-center gap-2 text-sm"><input type="radio" name="method" value="card" /> Debit or credit card, 2.99% + $0.30</label>
        </fieldset>
      </ActionForm>
    </Card>
  );
}
