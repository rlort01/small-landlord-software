import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card, EmptyState, Field, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { createEntity } from "@/lib/actions/portfolio";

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
    .select("id, name, entity_type, properties(count)")
    .order("name");
  if (error) throw new Error(error.message);
  return (
    <Table head={["Name", "Type", "Properties"]} empty={!data?.length && <EmptyState>No entities yet.</EmptyState>}>
      {(data ?? []).map((e) => (
        <tr key={e.id}>
          <Td>{e.name}</Td>
          <Td>{TYPE_LABELS[e.entity_type] ?? e.entity_type}</Td>
          <Td>{(e.properties as unknown as { count: number }[])[0]?.count ?? 0}</Td>
        </tr>
      ))}
    </Table>
  );
}
