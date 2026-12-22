import Link from "next/link";
import { Suspense } from "react";
import { Badge, ButtonLink, Card, EmptyState, PageHeader, Stat, Table, Td } from "@/components/ui";
import { requireTenant } from "@/lib/auth";
import { money, shortDate } from "@/lib/format";
import { canPay } from "@/lib/payments";

export default function PortalHome({ searchParams }: PageProps<"/portal">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Home searchParams={searchParams} />
    </Suspense>
  );
}

async function Home({ searchParams }: { searchParams: PageProps<"/portal">["searchParams"] }) {
  const { paid } = await searchParams;
  const { supabase, tenants, leases } = await requireTenant();
  const timeZone = leases[0]?.time_zone;
  const ids = leases.map((l) => l.lease_id);
  const [{ data: ledger }, { data: payments }, { data: autopays }] = ids.length
    ? await Promise.all([
        supabase.from("lease_ledger").select("lease_id, journal_entry_id, entry_date, description, charge_cents, payment_cents, balance_cents")
          .in("lease_id", ids).order("entry_date", { ascending: false }).order("created_at", { ascending: false }).order("line_id", { ascending: false }).limit(60),
        supabase.from("payments").select("id, lease_id, amount_cents, fee_cents, method, status, created_at, failure_reason")
          .in("lease_id", ids).order("created_at", { ascending: false }).limit(20),
        supabase.from("autopay_enrollments").select("lease_id, method").in("lease_id", ids).eq("status", "active"),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }];

  return (
    <>
      <PageHeader title={`Hi ${tenants[0].first_name}`} description="Your balance, payments and lease at a glance." />
      {paid === "1" && <p role="status" className="mb-4 rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-800">Payment received. Thank you!</p>}
      {paid === "processing" && <p role="status" className="mb-4 rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-800">Bank payment started. It usually clears in 1 to 3 business days, and we&apos;ll email your receipt when it does.</p>}
      {paid === "pending" && <p role="status" className="mb-4 rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-800">Payment submitted. It will show here once it clears.</p>}
      {!leases.length && <Card><EmptyState>Your landlord hasn&apos;t activated a lease for you yet.</EmptyState></Card>}
      {leases.map((l) => {
        const rows = (ledger ?? []).filter((r) => r.lease_id === l.lease_id);
        const pays = (payments ?? []).filter((p) => p.lease_id === l.lease_id);
        return (
          <section key={l.lease_id} className="mb-8 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold">{l.property_name} · {l.unit_label}</h2>
              <span className="text-sm text-zinc-500">{l.address} · Landlord: {l.owner_name}</span>
            </div>
            {l.payments_mode === "sandbox" && (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">Test mode: payments here are simulated and no money moves.</p>
            )}
            <div className="grid gap-4 sm:grid-cols-3">
              <Stat label="Balance due" value={money(Math.max(0, l.balance_due_cents))}
                hint={l.balance_due_cents < 0 ? `${money(-l.balance_due_cents)} credit` : undefined} />
              <Stat label="Monthly rent" value={money(l.rent_cents)} hint={`Due on day ${l.rent_due_day}${autopays?.some((a) => a.lease_id === l.lease_id) ? ". Autopay is on" : ""}`} />
              <Stat label="Deposit held" value={money(l.deposit_held_cents)} hint={`Lease ${shortDate(l.start_date)} – ${l.end_date ? shortDate(l.end_date) : "month to month"}`} />
            </div>
            {canPay(l) && (
              <div className="flex gap-3">
                <ButtonLink href={`/portal/pay?lease=${l.lease_id}`}>{l.status === "active" ? "Pay now or set up autopay" : "Pay now"}</ButtonLink>
                {l.status === "active" && <ButtonLink variant="secondary" href={`/portal/maintenance?lease=${l.lease_id}`}>Request maintenance</ButtonLink>}
              </div>
            )}
            {!!pays.length && (
              <Card title="Online payments">
                <Table head={["Date", "Method", "Amount", "Status"]}>
                  {pays.map((p) => (
                    <tr key={p.id}>
                      <Td>{shortDate(p.created_at, timeZone)}</Td>
                      <Td>{p.method === "ach" ? "Bank (ACH)" : "Card"}</Td>
                      <Td className="tabular-nums">{money(p.amount_cents)}{p.fee_cents ? ` + ${money(p.fee_cents)} fee` : ""}</Td>
                      <Td><Badge tone={p.status === "succeeded" ? "green" : p.status === "pending" || p.status === "processing" ? "amber" : "red"}>{p.status}</Badge>
                        {p.status === "succeeded" && <Link href={`/portal/receipts/${p.id}`} className="ml-2 text-xs text-brand-700 hover:underline">Receipt</Link>}</Td>
                    </tr>
                  ))}
                </Table>
              </Card>
            )}
            <Card title="Ledger">
              <Table head={["Date", "Description", "Charge", "Payment", "Balance"]} empty={!rows.length && <EmptyState>No charges yet.</EmptyState>}>
                {rows.map((r, i) => (
                  <tr key={`${r.journal_entry_id}-${i}`}>
                    <Td>{shortDate(r.entry_date)}</Td>
                    <Td>{r.description}</Td>
                    <Td className="tabular-nums">{Number(r.charge_cents) ? money(r.charge_cents) : ""}</Td>
                    <Td className="tabular-nums">{Number(r.payment_cents) ? money(r.payment_cents) : ""}</Td>
                    <Td className="tabular-nums">{money(r.balance_cents)}</Td>
                  </tr>
                ))}
              </Table>
            </Card>
          </section>
        );
      })}
    </>
  );
}
