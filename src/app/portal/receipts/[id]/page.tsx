import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Card, PageHeader } from "@/components/ui";
import { requireTenant } from "@/lib/auth";
import { money } from "@/lib/format";
import { receiptNumber } from "@/lib/receipts";

export default function ReceiptPage({ params }: PageProps<"/portal/receipts/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Receipt params={params} />
    </Suspense>
  );
}

async function Receipt({ params }: { params: PageProps<"/portal/receipts/[id]">["params"] }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase, leases } = await requireTenant();
  const { data: p } = await supabase.from("payments")
    .select("id, lease_id, amount_cents, fee_cents, method, status, settled_at, created_at, tenants(first_name, last_name)")
    .eq("id", id).eq("status", "succeeded").maybeSingle();
  if (!p) notFound();
  const lease = leases.find((l) => l.lease_id === p.lease_id);
  const t = p.tenants as unknown as { first_name: string; last_name: string } | null;
  const date = new Date(p.settled_at ?? p.created_at).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "America/New_York" });
  return (
    <>
      <PageHeader title="Payment receipt" description={`Receipt #${receiptNumber(p.id)}`} />
      <Card>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-zinc-500">Paid by</dt><dd>{t ? `${t.first_name} ${t.last_name}` : "—"}</dd></div>
          <div><dt className="text-zinc-500">Date</dt><dd>{date}</dd></div>
          <div><dt className="text-zinc-500">Paid to</dt><dd>{lease?.owner_name ?? "—"}</dd></div>
          <div><dt className="text-zinc-500">For</dt><dd>{lease ? `${lease.property_name} · ${lease.unit_label}, ${lease.address}` : "—"}</dd></div>
          <div><dt className="text-zinc-500">Method</dt><dd>{p.method === "ach" ? "Bank transfer (ACH)" : "Card"}</dd></div>
          <div><dt className="text-zinc-500">Applied to balance</dt><dd className="text-lg font-semibold">{money(p.amount_cents)}</dd></div>
          {Number(p.fee_cents) > 0 && <div><dt className="text-zinc-500">{p.method === "ach" ? "Bank fee" : "Card fee"}</dt><dd>{money(p.fee_cents)} (total charged {money(Number(p.amount_cents) + Number(p.fee_cents))})</dd></div>}
        </dl>
        <p className="mt-6 text-xs text-zinc-500">Print this page or save it as a PDF from your browser&apos;s print menu.</p>
      </Card>
    </>
  );
}
