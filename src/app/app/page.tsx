import Link from "next/link";
import { Suspense } from "react";
import { Badge, ButtonLink, Card, EmptyState, PageHeader, Stat, Table, Td } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { money, shortDate } from "@/lib/format";
import { PLAN_DOOR_LIMITS, PLAN_LABELS } from "@/lib/plans";

interface RentRollRow {
  property_id: string;
  property_name: string;
  unit_id: string;
  unit_label: string;
  lease_id: string | null;
  end_date: string | null;
  rent_cents: number | null;
  market_rent_cents: number | null;
  balance_due_cents: number;
  deposit_held_cents: number;
  is_vacant: boolean;
  tenant_names: string | null;
}

export default function DashboardPage() {
  return (
    <>
      <PageHeader title="Dashboard" action={<ButtonLink href="/app/properties">Add a property</ButtonLink>} />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading your portfolio…</p>}>
        <Dashboard />
      </Suspense>
    </>
  );
}

async function Dashboard() {
  const { supabase, workspace } = await requireWorkspace();
  const { data, error } = await supabase
    .from("rent_roll")
    .select("property_id, property_name, unit_id, unit_label, lease_id, end_date, rent_cents, market_rent_cents, balance_due_cents, deposit_held_cents, is_vacant, tenant_names")
    .order("property_name")
    .order("unit_label")
    .returns<RentRollRow[]>();
  if (error) throw new Error(error.message);
  const rows = data ?? [];

  const doors = rows.length;
  const occupied = rows.filter((r) => !r.is_vacant).length;
  const scheduledRent = rows.reduce((s, r) => s + Number(r.rent_cents ?? 0), 0);
  const pastDue = rows.reduce((s, r) => s + Math.max(0, Number(r.balance_due_cents)), 0);
  const deposits = rows.reduce((s, r) => s + Number(r.deposit_held_cents), 0);
  const limit = PLAN_DOOR_LIMITS[workspace.plan];

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Doors" value={`${doors} / ${limit}`} hint={`${PLAN_LABELS[workspace.plan]} plan`} />
        <Stat label="Occupancy" value={doors ? `${Math.round((occupied / doors) * 100)}%` : "—"} hint={`${occupied} occupied, ${doors - occupied} vacant`} />
        <Stat label="Monthly rent" value={money(scheduledRent)} hint="Active leases" />
        <Stat label="Balance due" value={money(pastDue)} hint={`${money(deposits)} in deposits held`} />
      </div>

      <Card title="Rent roll">
        <Table
          head={["Property", "Unit", "Tenant", "Rent", "Lease ends", "Balance due", ""]}
          empty={rows.length === 0 && <EmptyState>No units yet. <Link className="underline" href="/app/properties">Add your first property</Link>.</EmptyState>}
        >
          {rows.map((r) => (
            <tr key={r.unit_id}>
              <Td><Link className="hover:underline" href={`/app/properties/${r.property_id}`}>{r.property_name}</Link></Td>
              <Td>{r.unit_label}</Td>
              <Td>{r.is_vacant ? <Badge tone="amber">Vacant</Badge> : r.tenant_names}</Td>
              <Td className="tabular-nums">{r.rent_cents ? money(r.rent_cents) : <span className="text-zinc-400">{r.market_rent_cents ? `${money(r.market_rent_cents)} market` : "—"}</span>}</Td>
              <Td>{r.lease_id ? (r.end_date ? shortDate(r.end_date) : "Month to month") : "—"}</Td>
              <Td className="tabular-nums">{r.balance_due_cents > 0 ? <Badge tone="red">{money(r.balance_due_cents)}</Badge> : money(r.balance_due_cents)}</Td>
              <Td className="text-right">
                {r.lease_id
                  ? <Link className="text-emerald-700 hover:underline" href={`/app/leases/${r.lease_id}`}>Ledger</Link>
                  : <Link className="text-emerald-700 hover:underline" href={`/app/leases/new?unit=${r.unit_id}`}>Add lease</Link>}
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
