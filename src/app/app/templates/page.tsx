import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { RemoveButton } from "@/components/archive-controls";
import { Card, EmptyState, Field, Input, PageHeader, Select, Table, Td, Textarea } from "@/components/ui";
import { US_STATES } from "@/lib/address/states";
import { archiveTemplate, saveTemplate } from "@/lib/actions/esign";
import { requireWorkspace } from "@/lib/auth";
import { DEFAULT_LEASE_TEMPLATE, MERGE_FIELDS } from "@/lib/leases/template";

export default function TemplatesPage({ searchParams }: PageProps<"/app/templates">) {
  return (
    <>
      <PageHeader title="Lease templates" description="Reusable lease and addendum text. Fields in {{double_braces}} fill in from the lease when you create a document." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Templates searchParams={searchParams} /></Suspense>
    </>
  );
}

async function Templates({ searchParams }: { searchParams: PageProps<"/app/templates">["searchParams"] }) {
  const { id } = await searchParams;
  const { supabase } = await requireWorkspace();
  const { data } = await supabase.from("lease_templates").select("id, name, state, body, created_at").is("archived_at", null).order("name");
  const editing = (data ?? []).find((t) => t.id === id);
  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <Card title="Your templates" className="lg:col-span-2">
        <Table head={["Name", "State", ""]} empty={!data?.length && <EmptyState>None yet. The built-in lease is always available.</EmptyState>}>
          {(data ?? []).map((t) => (
            <tr key={t.id}>
              <Td><a className="font-medium hover:underline" href={`/app/templates?id=${t.id}`}>{t.name}</a></Td>
              <Td>{t.state ?? "Any"}</Td>
              <Td className="text-right"><RemoveButton action={archiveTemplate} id={t.id} label={t.name} /></Td>
            </tr>
          ))}
        </Table>
        <p className="mt-4 text-xs text-zinc-500">Available fields: {MERGE_FIELDS.map((f) => `{{${f}}}`).join(", ")}</p>
        <p className="mt-2 text-xs text-zinc-500">Templates are general information, not legal advice. Have each state&apos;s version reviewed by a landlord-tenant attorney.</p>
      </Card>
      <Card title={editing ? `Edit ${editing.name}` : "New template"} className="lg:col-span-3">
        <ActionForm action={saveTemplate} submitLabel="Save template" key={editing?.id ?? "new"}>
          {editing && <input type="hidden" name="id" value={editing.id} />}
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2"><Field label="Name"><Input name="name" required maxLength={120} defaultValue={editing?.name ?? "Residential lease"} /></Field></div>
            <Field label="State (optional)">
              <Select name="state" defaultValue={editing?.state ?? ""}>
                <option value="">Any state</option>
                {US_STATES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="Text"><Textarea name="body" required rows={24} defaultValue={editing?.body ?? DEFAULT_LEASE_TEMPLATE} /></Field>
        </ActionForm>
      </Card>
    </div>
  );
}
