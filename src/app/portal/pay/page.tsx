import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card, Field, Input, PageHeader, Select } from "@/components/ui";
import { SmallActionButton } from "@/components/small-action";
import { startAutopay, startPayment, stopAutopay } from "@/lib/actions/portal";
import { type TenantLease, requireTenant } from "@/lib/auth";
import { money } from "@/lib/format";
import { canPay, providerStatus } from "@/lib/payments";

export default function PayPage({ searchParams }: PageProps<"/portal/pay">) {
  return (
    <>
      <PageHeader title="Pay rent" description="Bank payments (ACH) are free unless your landlord passes on the bank's processing fee (0.8%, at most $5). Cards add a 2.99% + $0.30 convenience fee." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <PayForm searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const METHODS = { ach: "bank account", card: "card" };

/** Autopay for one lease: what's on now, or the form to turn it on. */
async function Autopay({ lease, starting }: { lease: TenantLease; starting: boolean }) {
  const { supabase } = await requireTenant();
  const { connect } = providerStatus();
  const { data: current } = await supabase.from("autopay_enrollments").select("method, max_cents, last_error")
    .eq("lease_id", lease.lease_id).eq("status", "active").maybeSingle();
  if (current) {
    return (
      <Card title="Autopay is on" className="max-w-lg">
        <p className="mb-3 text-sm">
          Your full balance is charged to your {METHODS[current.method as keyof typeof METHODS]} on day {lease.rent_due_day} of each month, up to {money(current.max_cents)}. We&apos;ll tell you the amount about 3 days before.
        </p>
        {current.last_error && <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">The last try didn&apos;t go through: {current.last_error}</p>}
        <SmallActionButton action={stopAutopay} id={lease.lease_id} label="Turn off autopay" />
      </Card>
    );
  }
  if (!connect && lease.payments_mode !== "sandbox") return null;
  // Room for late fees or an extra charge, rounded up to $50.
  const suggested = Math.ceil((lease.rent_cents * 1.25) / 5000) * 50;
  return (
    <Card title="Set up autopay" className="max-w-lg">
      {starting && <p role="status" className="mb-4 rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-800">Thanks! Autopay turns on as soon as Stripe confirms your account, usually within a minute. Refresh this page to check.</p>}
      <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">Pay your full balance automatically on day {lease.rent_due_day} of each month. It starts with the next due date, and you can turn it off any time.</p>
      <ActionForm action={startAutopay} submitLabel="Turn on autopay">
        <input type="hidden" name="lease_id" value={lease.lease_id} />
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Pay with</legend>
          <label className="flex items-center gap-2 text-sm"><input type="radio" name="method" value="ach" defaultChecked /> Bank account (ACH), free or at most $5</label>
          <label className="flex items-center gap-2 text-sm"><input type="radio" name="method" value="card" /> Debit or credit card, 2.99% + $0.30 each time</label>
        </fieldset>
        <Field label="Never charge more than" hint="If a month's balance is higher, nothing is charged and we'll tell you.">
          <Input name="max_amount" required inputMode="decimal" defaultValue={suggested.toFixed(2)} />
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="agree" required className="mt-1" />
          <span>
            I authorize {lease.owner_name} to charge the account I choose on each rent due date for my full balance on that day, including rent, other charges and late fees, plus any processing fee shown when I pay online.
            The amount can change from month to month, but one charge will never be more than the limit above. I&apos;ll be told the amount about 3 days ahead. This continues until I turn autopay off here, which I can do any time before the due date.
          </span>
        </label>
      </ActionForm>
    </Card>
  );
}

async function PayForm({ searchParams }: { searchParams: PageProps<"/portal/pay">["searchParams"] }) {
  const { lease, autopay } = await searchParams;
  const { leases } = await requireTenant();
  const active = leases.filter(canPay);
  const selected = active.find((l) => l.lease_id === lease) ?? active[0];
  if (!selected) return <Card><p className="text-sm text-zinc-500">You have nothing to pay right now.</p></Card>;
  const { stripe: stripeOn, connect } = providerStatus();
  return (
    <div className="space-y-6">
    <Card className="max-w-lg">
      {connect && (
        <p className="mb-4 text-sm text-zinc-600">
          You&apos;ll finish on Stripe&apos;s secure page. For a bank payment, sign in to your bank there to connect it; we never see your account number.
        </p>
      )}
      {selected.payments_mode === "sandbox" && !connect && (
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
          <label className="flex items-center gap-2 text-sm"><input type="radio" name="method" value="ach" defaultChecked /> Bank account (ACH), 1–3 business days, free or at most $5 (any fee shows at checkout)</label>
          <label className="flex items-center gap-2 text-sm"><input type="radio" name="method" value="card" /> Debit or credit card, 2.99% + $0.30</label>
        </fieldset>
      </ActionForm>
    </Card>
    {selected.status === "active" && <Autopay lease={selected} starting={autopay === "started"} />}
    </div>
  );
}
