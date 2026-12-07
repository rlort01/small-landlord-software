import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Badge, Card, EmptyState, PageHeader, Stat, Table, Td } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { money, shortDate } from "@/lib/format";

export default function TenantPage({ params }: PageProps<"/app/tenants/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Tenant params={params} />
    </Suspense>
  );
}

type LeaseRow = {
  leases: {
    id: string; status: string; start_date: string; end_date: string | null; rent_cents: number;
    units: { id: string; label: string; properties: { id: string; name: string } };
  };
};

async function Tenant({ params }: { params: PageProps<"/app/tenants/[id]">["params"] }) {
  const { id } = await params;
  const { supabase } = await requireWorkspace();
  const { data: tenant } = await supabase.from("tenants")
    .select("id, first_name, last_name, email, phone, user_id, created_at").eq("id", id).maybeSingle();
  if (!tenant) notFound();
  const { data } = await supabase.from("lease_tenants")
    .select("leases(id, status, start_date, end_date, rent_cents, units(id, label, properties(id, name)))")
    .eq("tenant_id", id);
  const leases = ((data ?? []) as unknown as LeaseRow[]).map((r) => r.leases)
    .sort((a, b) => b.start_date.localeCompare(a.start_date));
  const ids = leases.map((l) => l.id);
  const { data: balances } = ids.length
    ? await supabase.from("lease_balances").select("lease_id, balance_due_cents, deposit_held_cents").in("lease_id", ids)
    : { data: [] };
  const bal = new Map((balances ?? []).map((b) => [b.lease_id, b]));
  const active = leases.find((l) => l.status === "active");
  const owed = leases.reduce((s, l) => s + Math.max(0, Number(bal.get(l.id)?.balance_due_cents ?? 0)), 0);

  return (
    <>
      <PageHeader
        title={`${tenant.first_name} ${tenant.last_name}`}
        description={[tenant.email, tenant.phone].filter(Boolean).join(" · ") || "No contact details"}
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Lives at" value={active ? `${active.units.properties.name} · ${active.units.label}` : "No active lease"} href={active ? `/app/units/${active.units.id}` : undefined} />
        <Stat label="Balance due" value={money(owed)} href={active ? `/app/leases/${active.id}` : undefined} />
        <Stat label="Tenant portal" value={tenant.user_id ? "Active" : "Not set up"} />
      </div>
      <div className="mb-4 flex gap-4 text-sm">
        {tenant.email && <a className="text-emerald-700 hover:underline" href={`mailto:${tenant.email}`}>Email</a>}
        {tenant.phone && <a className="text-emerald-700 hover:underline" href={`tel:${tenant.phone}`}>Call</a>}
      </div>
      <Card title="Leases">
        <Table head={["Unit", "Start", "End", "Rent", "Balance", "Status"]} empty={!leases.length && <EmptyState>No leases yet.</EmptyState>}>
          {leases.map((l) => (
            <tr key={l.id}>
              <Td>
                <Link className="hover:underline" href={`/app/properties/${l.units.properties.id}`}>{l.units.properties.name}</Link>{" · "}
                <Link className="hover:underline" href={`/app/units/${l.units.id}`}>{l.units.label}</Link>
              </Td>
              <Td>{shortDate(l.start_date)}</Td>
              <Td>{l.end_date ? shortDate(l.end_date) : "Month to month"}</Td>
              <Td className="tabular-nums"><Link className="hover:underline" href={`/app/leases/${l.id}`}>{money(l.rent_cents)}</Link></Td>
              <Td className="tabular-nums"><Link className="hover:underline" href={`/app/leases/${l.id}`}>{money(bal.get(l.id)?.balance_due_cents)}</Link></Td>
              <Td><Badge tone={l.status === "active" ? "green" : "zinc"}>{l.status}</Badge></Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
