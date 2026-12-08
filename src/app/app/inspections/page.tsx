import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, EmptyState, Field, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { createInspection } from "@/lib/actions/inspections";
import { requireWorkspace } from "@/lib/auth";
import { shortDate } from "@/lib/format";
import { INSPECTION_KINDS } from "@/lib/inspections";

export default function InspectionsPage({ searchParams }: PageProps<"/app/inspections">) {
  return (
    <>
      <PageHeader title="Inspections" description="Walk the property on your phone: rate each item, add notes and snap photos. Everything saves as you go." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <Inspections searchParams={searchParams} />
      </Suspense>
    </>
  );
}

type Row = {
  id: string; kind: keyof typeof INSPECTION_KINDS; status: string; inspection_date: string;
  properties: { name: string } | null; units: { label: string } | null;
  inspection_items: { condition: string | null }[];
};

async function Inspections({ searchParams }: { searchParams: PageProps<"/app/inspections">["searchParams"] }) {
  const sp = await searchParams;
  const { supabase } = await requireWorkspace();
  const [list, props] = await Promise.all([
    supabase.from("inspections")
      .select("id, kind, status, inspection_date, properties(name), units(label), inspection_items(condition)")
      .order("inspection_date", { ascending: false }).order("created_at", { ascending: false }).limit(200).returns<Row[]>(),
    supabase.from("properties").select("id, name, units(id, label, archived_at)").is("archived_at", null).order("name"),
  ]);
  if (list.error) throw new Error(list.error.message);
  const pre = typeof sp.unit === "string" ? `u:${sp.unit}` : typeof sp.property === "string" ? `p:${sp.property}` : "";

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card title="Start an inspection" className="lg:order-2">
        {!props.data?.length ? <EmptyState>Add a property first.</EmptyState> : (
          <ActionForm action={createInspection} submitLabel="Start inspection">
            <Field label="Where">
              <Select name="where" required defaultValue={pre}>
                <option value="" disabled>Choose a property or unit</option>
                {props.data.map((p) => {
                  const units = ((p.units ?? []) as { id: string; label: string; archived_at: string | null }[]).filter((u) => !u.archived_at);
                  return (
                    <optgroup key={p.id} label={p.name}>
                      <option value={`p:${p.id}`}>{p.name} (whole property)</option>
                      {units.map((u) => <option key={u.id} value={`u:${u.id}`}>{p.name} · {u.label}</option>)}
                    </optgroup>
                  );
                })}
              </Select>
            </Field>
            <Field label="Type">
              <Select name="kind" defaultValue="move_in">
                {Object.entries(INSPECTION_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Date"><Input name="inspection_date" type="date" /></Field>
              <Field label="Inspector"><Input name="inspector_name" maxLength={120} placeholder="Your name" /></Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="include_exterior" /> Include the exterior</label>
            <p className="text-xs text-zinc-500">The checklist is built from the unit&apos;s bedrooms and bathrooms. You can add or remove items.</p>
          </ActionForm>
        )}
      </Card>
      <Card title="All inspections" className="lg:col-span-2">
        <Table head={["Date", "Where", "Type", "Progress", "Status"]} empty={!list.data?.length && <EmptyState>No inspections yet.</EmptyState>}>
          {(list.data ?? []).map((i) => {
            const done = i.inspection_items.filter((x) => x.condition).length;
            const issues = i.inspection_items.filter((x) => x.condition === "poor" || x.condition === "damaged").length;
            return (
              <tr key={i.id}>
                <Td>{shortDate(i.inspection_date)}</Td>
                <Td><Link className="font-medium hover:underline" href={`/app/inspections/${i.id}`}>{i.properties?.name}{i.units ? ` · ${i.units.label}` : ""}</Link></Td>
                <Td>{INSPECTION_KINDS[i.kind]}</Td>
                <Td className="tabular-nums">{done}/{i.inspection_items.length}{issues > 0 && <span className="ml-2"><Badge tone="red">{issues} issue{issues === 1 ? "" : "s"}</Badge></span>}</Td>
                <Td>{i.status === "completed" ? <Badge tone="green">Completed</Badge> : <Badge tone="amber">In progress</Badge>}</Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </div>
  );
}
