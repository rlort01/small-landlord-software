import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { AddressFields } from "@/components/address-fields";
import { EntitySelect } from "@/components/entity-select";
import { ButtonLink, Card, EmptyState, Field, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { createProperty } from "@/lib/actions/portfolio";

export default function PropertiesPage() {
  return (
    <>
      <PageHeader title="Properties" action={<ButtonLink href="/app/import" variant="secondary">Import from another tool</ButtonLink>} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Your properties" className="lg:col-span-2">
          <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><PropertyList /></Suspense>
        </Card>
        <Card title="Add a property">
          <ActionForm action={createProperty} submitLabel="Add property">
            <Field label="Owned by">
              <Suspense fallback={<Select disabled><option>Loading…</option></Select>}><EntitySelect /></Suspense>
            </Field>
            <AddressFields compact />
            <Field label="Nickname (optional)"><Input name="name" maxLength={100} placeholder="Defaults to the address" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Type">
                <Select name="property_type" defaultValue="single_family">
                  <option value="single_family">Single family</option>
                  <option value="multi_family">Multi-family</option>
                  <option value="condo">Condo</option>
                  <option value="townhouse">Townhouse</option>
                  <option value="mobile_home">Mobile home</option>
                  <option value="other">Other</option>
                </Select>
              </Field>
              <Field label="Units"><Input name="unit_count" type="number" min={1} max={50} defaultValue={1} /></Field>
            </div>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}

async function PropertyList() {
  const { supabase } = await requireWorkspace();
  const { data, error } = await supabase
    .from("properties")
    .select("id, name, city, state, entities(name), units(count)")
    .is("archived_at", null)
    .is("units.archived_at", null)
    .order("name");
  if (error) throw new Error(error.message);
  return (
    <Table head={["Property", "Location", "Owner", "Units"]} empty={!data?.length && <EmptyState>No properties yet. Add one, or <Link className="text-brand-700 hover:underline" href="/app/import">import them from TurboTenant, RentRedi, Avail or a spreadsheet</Link>.</EmptyState>}>
      {(data ?? []).map((p) => (
        <tr key={p.id}>
          <Td><Link className="font-medium hover:underline" href={`/app/properties/${p.id}`}>{p.name}</Link></Td>
          <Td>{p.city}, {p.state}</Td>
          <Td>{(p.entities as unknown as { name: string } | null)?.name}</Td>
          <Td>{(p.units as unknown as { count: number }[])[0]?.count ?? 0}</Td>
        </tr>
      ))}
    </Table>
  );
}
