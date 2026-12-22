import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "@/components/print-button";
import { requireWorkspace } from "@/lib/auth";
import { money, shortDate } from "@/lib/format";

export default function DepositStatementPage({ params }: PageProps<"/app/leases/[id]/deposit">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Statement params={params} />
    </Suspense>
  );
}

async function Statement({ params }: { params: PageProps<"/app/leases/[id]/deposit">["params"] }) {
  const { id } = await params;
  const { supabase } = await requireWorkspace();
  const [{ data: s }, { data: lease }] = await Promise.all([
    supabase.from("deposit_settlements")
      .select("settled_on, deposit_cents, balance_before_cents, deductions, refund_cents, still_owed_cents, forwarding_address")
      .eq("lease_id", id).is("voided_at", null).maybeSingle(),
    supabase.from("leases")
      .select(`start_date, end_date, move_out_date, lease_tenants(tenants(first_name, last_name)),
               units(label, properties(name, address_line1, city, state, postal_code, entities(name)))`).eq("id", id).maybeSingle(),
  ]);
  if (!s || !lease) notFound();
  const unit = lease.units as unknown as {
    label: string;
    properties: { name: string; address_line1: string; city: string; state: string; postal_code: string; entities: { name: string } };
  };
  const p = unit.properties;
  const tenants = (lease.lease_tenants as unknown as { tenants: { first_name: string; last_name: string } }[])
    .map((t) => `${t.tenants.first_name} ${t.tenants.last_name}`).join(", ");
  const before = Number(s.balance_before_cents);
  const deductions = s.deductions as { description: string; amount_cents: number }[];
  const refund = Number(s.refund_cents);
  const owed = Number(s.still_owed_cents);

  return (
    <article className="mx-auto max-w-2xl rounded-lg border border-line bg-white p-8 text-sm text-zinc-900 print:border-0 print:p-0">
      <div className="mb-6 flex items-center justify-between print:hidden">
        <Link className="text-brand-700 hover:underline" href={`/app/leases/${id}`}>Back to the lease</Link>
        <PrintButton />
      </div>
      <h1 className="text-xl font-semibold">Security deposit statement</h1>
      <p className="mt-1 text-zinc-600">{shortDate(s.settled_on)}</p>
      <dl className="my-6 grid grid-cols-2 gap-4">
        <div><dt className="text-xs uppercase text-zinc-500">From</dt><dd>{p.entities.name}</dd></div>
        <div>
          <dt className="text-xs uppercase text-zinc-500">To</dt>
          <dd>{tenants}</dd>
          {s.forwarding_address && <dd className="whitespace-pre-line">{s.forwarding_address}</dd>}
        </div>
        <div><dt className="text-xs uppercase text-zinc-500">Rental</dt><dd>{p.address_line1}, {unit.label}<br />{p.city}, {p.state} {p.postal_code}</dd></div>
        <div><dt className="text-xs uppercase text-zinc-500">Tenancy</dt><dd>{shortDate(lease.start_date)} to {shortDate(lease.move_out_date ?? lease.end_date)}</dd></div>
      </dl>
      <table className="w-full">
        <tbody className="divide-y divide-zinc-200 border-y border-zinc-300">
          <Row label="Security deposit held" cents={Number(s.deposit_cents)} />
          {before < 0 && <Row label="Credit on the tenant's account" cents={-before} />}
          {before > 0 && <Row label="Unpaid rent and charges" cents={-before} />}
          {deductions.map((d, i) => <Row key={i} label={d.description} cents={-d.amount_cents} />)}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td className="py-3">{owed > 0 ? "Still owed by the tenant" : "Refund to the tenant"}</td>
            <td className="py-3 text-right tabular-nums">{money(owed > 0 ? owed : refund)}</td>
          </tr>
        </tfoot>
      </table>
      <p className="mt-6 text-xs text-zinc-500">
        States set their own rules for what this statement must include, such as receipts or how it is delivered.
        This is a record, not legal advice.
      </p>
    </article>
  );
}

function Row({ label, cents }: { label: string; cents: number }) {
  return (
    <tr>
      <td className="py-2">{label}</td>
      <td className="py-2 text-right tabular-nums">{cents < 0 ? `(${money(-cents)})` : money(cents)}</td>
    </tr>
  );
}
