import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, EmptyState, Field, Input, PageHeader, Table, Td } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { createUnit, removeUnit, restoreUnit } from "@/lib/actions/portfolio";
import { RemoveButton, RestoreButton } from "@/components/archive-controls";
import { money, shortDate } from "@/lib/format";
import { DocumentsCard } from "@/components/documents-card";
import { InspectionsCard } from "@/components/inspections-card";
import { AccessCard, AssetsCard, PropertyDetailsCard, UtilitiesCard, type PropertyRow } from "@/components/property-sections";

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
  const { supabase, workspace } = await requireWorkspace();
  const { data: property } = await supabase
    .from("properties")
    .select("*, entities(name)")
    .eq("id", id)
    .maybeSingle();
  if (!property) notFound();

  const { data: units } = await supabase
    .from("rent_roll")
    .select("unit_id, unit_label, lease_id, rent_cents, market_rent_cents, tenant_names, balance_due_cents, is_vacant")
    .eq("property_id", id)
    .order("unit_label");

  const unitOptions = (units ?? []).map((u) => ({ id: u.unit_id as string, label: u.unit_label as string }));
  const { data: archived } = await supabase
    .from("units")
    .select("id, label, archived_at")
    .eq("property_id", id)
    .not("archived_at", "is", null)
    .order("label");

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
                <Td className="font-medium"><Link className="hover:underline" href={`/app/units/${u.unit_id}`}>{u.unit_label}</Link></Td>
                <Td>{u.is_vacant ? <Badge tone="amber">Vacant</Badge> : <Badge tone="green">{u.tenant_names}</Badge>}</Td>
                <Td className="tabular-nums">{u.rent_cents ? money(u.rent_cents) : u.market_rent_cents ? `${money(u.market_rent_cents)} market` : "—"}</Td>
                <Td className="tabular-nums">{u.lease_id ? money(u.balance_due_cents) : "—"}</Td>
                <Td className="text-right">
                  {u.lease_id
                    ? <Link className="text-brand-700 hover:underline" href={`/app/leases/${u.lease_id}`}>Ledger</Link>
                    : (
                      <span className="inline-flex items-center gap-4">
                        <Link className="text-brand-700 hover:underline" href={`/app/leases/new?unit=${u.unit_id}`}>Add lease</Link>
                        <RemoveButton action={removeUnit} id={u.unit_id} label={u.unit_label} />
                      </span>
                    )}
                </Td>
              </tr>
            ))}
          </Table>
          <p className="mt-3 text-xs text-zinc-500">
            Removing a unit deletes it if it was never used. A unit with lease or ledger history is archived instead,
            so your records stay intact. Archived units don&apos;t count toward your plan. End a lease before removing its unit.
          </p>
          {!!archived?.length && (
            <div className="mt-6">
              <h3 className="mb-2 text-sm font-medium text-zinc-700">Archived units</h3>
              <Table head={["Unit", "Archived", ""]}>
                {archived.map((a) => (
                  <tr key={a.id}>
                    <Td className="text-zinc-500"><Link className="hover:underline" href={`/app/units/${a.id}`}>{a.label}</Link></Td>
                    <Td className="text-zinc-500">{shortDate(a.archived_at as string, workspace.time_zone)}</Td>
                    <Td className="text-right"><RestoreButton action={restoreUnit} id={a.id} /></Td>
                  </tr>
                ))}
              </Table>
            </div>
          )}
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
      <div className="mt-6 space-y-6">
        <PropertyDetailsCard p={property as unknown as PropertyRow} />
        <div className="grid gap-6 lg:grid-cols-2">
          <DocumentsCard supabase={supabase} workspace={workspace} scope={{ propertyId: property.id }} title="Photos" photos />
          <DocumentsCard supabase={supabase} workspace={workspace} scope={{ propertyId: property.id }} />
        </div>
        <InspectionsCard supabase={supabase} propertyId={property.id} />
        <UtilitiesCard supabase={supabase} propertyId={property.id} units={unitOptions} />
        <AssetsCard timeZone={workspace.time_zone} supabase={supabase} propertyId={property.id} units={unitOptions} />
        <AccessCard supabase={supabase} propertyId={property.id} units={unitOptions} />
      </div>
    </>
  );
}
