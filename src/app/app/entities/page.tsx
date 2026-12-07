import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card, EmptyState, Field, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { createEntity, removeEntity, restoreEntity } from "@/lib/actions/portfolio";
import { RemoveButton, RestoreButton } from "@/components/archive-controls";

const TYPE_LABELS: Record<string, string> = {
  individual: "Individual", llc: "LLC", partnership: "Partnership", corporation: "Corporation", trust: "Trust",
};

export default function EntitiesPage() {
  return (
    <>
      <PageHeader title="Owners & LLCs" description="Each owner keeps separate books, bank accounts and tax reports." />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Your entities" className="lg:col-span-2">
          <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><EntityList /></Suspense>
        </Card>
        <Card title="Add an entity">
          <ActionForm action={createEntity} submitLabel="Add entity">
            <Field label="Legal name"><Input name="name" required maxLength={100} placeholder="Oak Street Holdings LLC" /></Field>
            <Field label="Type">
              <Select name="entity_type" defaultValue="llc">
                {Object.entries(TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </Field>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}

async function EntityList() {
  const { supabase } = await requireWorkspace();
  const { data, error } = await supabase
    .from("entities")
    .select("id, name, entity_type, archived_at, properties(count)")
    .is("properties.archived_at", null)
    .order("name");
  if (error) throw new Error(error.message);
  const active = (data ?? []).filter((e) => !e.archived_at);
  const archived = (data ?? []).filter((e) => e.archived_at);
  return (
    <>
      <Table head={["Name", "Type", "Properties", ""]} empty={!active.length && <EmptyState>No entities yet.</EmptyState>}>
        {active.map((e) => (
          <tr key={e.id}>
            <Td>{e.name}</Td>
            <Td>{TYPE_LABELS[e.entity_type] ?? e.entity_type}</Td>
            <Td>{(e.properties as unknown as { count: number }[])[0]?.count ?? 0}</Td>
            <Td className="text-right"><RemoveButton action={removeEntity} id={e.id} label={e.name} /></Td>
          </tr>
        ))}
      </Table>
      <p className="mt-3 text-xs text-zinc-500">
        Removing an entity deletes it, with its properties and units, if it has no leases or transactions. Otherwise it is
        archived along with its properties: hidden and not counted toward your plan, with its books kept for taxes.
        End active leases first.
      </p>
      {archived.length > 0 && (
        <div className="mt-6">
          <h3 className="mb-2 text-sm font-medium text-zinc-700">Archived</h3>
          <Table head={["Name", "Type", ""]}>
            {archived.map((e) => (
              <tr key={e.id}>
                <Td className="text-zinc-500">{e.name}</Td>
                <Td className="text-zinc-500">{TYPE_LABELS[e.entity_type] ?? e.entity_type}</Td>
                <Td className="text-right"><RestoreButton action={restoreEntity} id={e.id} /></Td>
              </tr>
            ))}
          </Table>
        </div>
      )}
    </>
  );
}
