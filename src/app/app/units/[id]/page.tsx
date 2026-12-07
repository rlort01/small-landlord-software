import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { RemoveButton } from "@/components/archive-controls";
import { Badge, ButtonLink, Card, EmptyState, PageHeader, Stat, Table, Td } from "@/components/ui";
import { removeUnit } from "@/lib/actions/portfolio";
import { requireWorkspace } from "@/lib/auth";
import { money, shortDate } from "@/lib/format";

export default function UnitPage({ params }: PageProps<"/app/units/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Unit params={params} />
    </Suspense>
  );
}

type LeaseRow = {
  id: string; status: string; start_date: string; end_date: string | null; rent_cents: number;
  lease_tenants: { tenants: { id: string; first_name: string; last_name: string } }[];
};

async function Unit({ params }: { params: PageProps<"/app/units/[id]">["params"] }) {
  const { id } = await params;
  const { supabase } = await requireWorkspace();
  const { data: unit } = await supabase
    .from("units")
    .select("id, label, bedrooms, bathrooms, square_feet, market_rent_cents, archived_at, properties(id, name, entities(name))")
    .eq("id", id).maybeSingle();
  if (!unit) notFound();
  const property = unit.properties as unknown as { id: string; name: string; entities: { name: string } | null };

  const { data: leasesData } = await supabase.from("leases")
    .select("id, status, start_date, end_date, rent_cents, lease_tenants(tenants(id, first_name, last_name))")
    .eq("unit_id", id).order("start_date", { ascending: false });
  const leases = (leasesData ?? []) as unknown as LeaseRow[];
  const active = leases.find((l) => l.status === "active");
  const { data: bal } = active
    ? await supabase.from("lease_balances").select("balance_due_cents, deposit_held_cents").eq("lease_id", active.id).maybeSingle()
    : { data: null };

  const names = (l: LeaseRow) => l.lease_tenants.map((lt, i) => (
    <span key={lt.tenants.id}>{i > 0 && ", "}<Link className="hover:underline" href={`/app/tenants/${lt.tenants.id}`}>{lt.tenants.first_name} {lt.tenants.last_name}</Link></span>
  ));
  const specs = [unit.bedrooms != null && `${unit.bedrooms} bd`, unit.bathrooms != null && `${unit.bathrooms} ba`, unit.square_feet && `${unit.square_feet} sq ft`].filter(Boolean).join(" · ");

  return (
    <>
      <PageHeader
        title={`${property.name} · ${unit.label}`}
        description={[specs, property.entities?.name && `Owned by ${property.entities.name}`].filter(Boolean).join(" · ")}
        action={
          <div className="flex items-center gap-4">
            {unit.archived_at && <Badge>Archived</Badge>}
            <Link className="text-sm text-emerald-700 hover:underline" href={`/app/maintenance?unit=${unit.id}`}>Report an issue</Link>
            <Link className="text-sm text-emerald-700 hover:underline" href={`/app/properties/${property.id}`}>View property</Link>
            {!active && !unit.archived_at && <ButtonLink href={`/app/leases/new?unit=${unit.id}`}>Add lease</ButtonLink>}
          </div>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <Stat label="Status" value={active ? "Occupied" : "Vacant"} href={active ? `/app/leases/${active.id}` : undefined} />
        <Stat label="Rent" value={active ? money(active.rent_cents) : unit.market_rent_cents ? money(unit.market_rent_cents) : "—"} hint={active ? "Current lease" : "Market rent"} href={active ? `/app/leases/${active.id}` : undefined} />
        <Stat label="Balance due" value={active ? money(bal?.balance_due_cents) : "—"} href={active ? `/app/leases/${active.id}` : undefined} />
        <Stat label="Deposit held" value={active ? money(bal?.deposit_held_cents) : "—"} href={active ? `/app/leases/${active.id}` : undefined} />
      </div>
      <Card title="Leases">
        <Table head={["Tenants", "Start", "End", "Rent", "Status", ""]} empty={!leases.length && <EmptyState>No leases on this unit yet.</EmptyState>}>
          {leases.map((l) => (
            <tr key={l.id}>
              <Td>{names(l)}</Td>
              <Td>{shortDate(l.start_date)}</Td>
              <Td>{l.end_date ? shortDate(l.end_date) : "Month to month"}</Td>
              <Td className="tabular-nums">{money(l.rent_cents)}</Td>
              <Td><Badge tone={l.status === "active" ? "green" : "zinc"}>{l.status}</Badge></Td>
              <Td className="text-right"><Link className="text-emerald-700 hover:underline" href={`/app/leases/${l.id}`}>Ledger</Link></Td>
            </tr>
          ))}
        </Table>
        {!active && !unit.archived_at && (
          <div className="mt-4 text-right"><RemoveButton action={removeUnit} id={unit.id} label={unit.label} /></div>
        )}
      </Card>
    </>
  );
}
