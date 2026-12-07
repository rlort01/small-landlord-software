import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, EmptyState, Field, Input, PageHeader, Table, Td } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { createUnit } from "@/lib/actions/portfolio";
import { money } from "@/lib/format";

export default function PropertyPage({ params, searchParams }: PageProps<"/app/properties/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Property params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Property({ params, searchParams }: PageProps<"/app/properties/[id]">) {
  const { id } = await params;
  const { unit_error } = await searchParams;
  const { supabase } = await requireWorkspace();
  const { data: property } = await supabase
    .from("properties")
    .select("id, name, address_line1, address_line2, city, state, postal_code, entities(name)")
    .eq("id", id)
    .maybeSingle();
  if (!property) notFound();

  const { data: units } = await supabase
    .from("rent_roll")
    .select("unit_id, unit_label, lease_id, rent_cents, market_rent_cents, tenant_names, balance_due_cents, is_vacant")
    .eq("property_id", id)
    .order("unit_label");

  return (
    <>
      <PageHeader
        title={property.name}
        description={`${property.address_line1}${property.address_line2 ? `, ${property.address_line2}` : ""}, ${property.city}, ${property.state} ${property.postal_code} · Owned by ${(property.entities as unknown as { name: string } | null)?.name ?? "—"}`}
      />
      {unit_error && (
        <p className="mb-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          The property was saved, but its units couldn&apos;t be added. You may have reached your plan&apos;s door limit.
        </p>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Units" className="lg:col-span-2">
          <Table head={["Unit", "Status", "Rent", "Balance", ""]} empty={!units?.length && <EmptyState>No units yet.</EmptyState>}>
            {(units ?? []).map((u) => (
              <tr key={u.unit_id}>
                <Td className="font-medium">{u.unit_label}</Td>
                <Td>{u.is_vacant ? <Badge tone="amber">Vacant</Badge> : <Badge tone="green">{u.tenant_names}</Badge>}</Td>
                <Td className="tabular-nums">{u.rent_cents ? money(u.rent_cents) : u.market_rent_cents ? `${money(u.market_rent_cents)} market` : "—"}</Td>
                <Td className="tabular-nums">{u.lease_id ? money(u.balance_due_cents) : "—"}</Td>
                <Td className="text-right">
                  {u.lease_id
                    ? <Link className="text-emerald-700 hover:underline" href={`/app/leases/${u.lease_id}`}>Ledger</Link>
                    : <Link className="text-emerald-700 hover:underline" href={`/app/leases/new?unit=${u.unit_id}`}>Add lease</Link>}
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Add a unit">
          <ActionForm action={createUnit} submitLabel="Add unit">
            <input type="hidden" name="property_id" value={property.id} />
            <Field label="Unit name"><Input name="label" required maxLength={50} placeholder="e.g. 2B" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Beds"><Input name="bedrooms" type="number" min={0} step={0.5} /></Field>
              <Field label="Baths"><Input name="bathrooms" type="number" min={0} step={0.5} /></Field>
            </div>
            <Field label="Market rent"><Input name="market_rent" inputMode="decimal" placeholder="1,500" /></Field>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
