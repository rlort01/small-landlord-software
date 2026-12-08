import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { RemoveButton } from "@/components/archive-controls";
import { InspectionWalkthrough } from "@/components/inspection-walkthrough";
import { SmallActionButton } from "@/components/small-action";
import { Badge, ButtonLink, Card, Field, Input, PageHeader, Textarea } from "@/components/ui";
import { addInspectionItem, deleteInspection, setInspectionStatus, updateInspection } from "@/lib/actions/inspections";
import { loadInspection } from "@/lib/inspections-db";
import { shortDate } from "@/lib/format";
import { INSPECTION_KINDS, summarize } from "@/lib/inspections";

export default function InspectionPage({ params }: PageProps<"/app/inspections/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Inspection params={params} />
    </Suspense>
  );
}

async function Inspection({ params }: { params: PageProps<"/app/inspections/[id]">["params"] }) {
  const { id } = await params;
  const data = await loadInspection(id);
  if (!data) notFound();
  const { insp, items, photos, workspace, tenants } = data;
  const done = insp.status === "completed";
  const s = summarize(items);
  const where = `${insp.properties?.name ?? "Property"}${insp.units ? ` · ${insp.units.label}` : ""}`;

  return (
    <>
      <p className="mb-2 text-sm"><Link href="/app/inspections" className="text-brand-700 hover:underline">← Inspections</Link></p>
      <PageHeader title={`${INSPECTION_KINDS[insp.kind]} inspection`}
        description={`${where} · ${shortDate(insp.inspection_date)}${tenants.length ? ` · Tenant: ${tenants.join(", ")}` : ""}`}
        action={
          <div className="flex flex-wrap items-center gap-3">
            {done ? <Badge tone="green">Completed</Badge> : <Badge tone="amber">In progress</Badge>}
            <ButtonLink variant="secondary" href={`/app/inspections/${insp.id}/report`}>Report</ButtonLink>
          </div>
        } />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <InspectionWalkthrough inspectionId={insp.id} workspaceId={workspace.id} items={items} photos={photos} readOnly={done} />
        </div>
        <div className="space-y-6">
          <Card title="Finish">
            <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
              {s.done} of {s.total} items checked{s.issues ? `, ${s.issues} need attention` : ""}.
            </p>
            {done
              ? <SmallActionButton action={setInspectionStatus} id={insp.id} label="Reopen for edits" extra={{ status: "in_progress" }} />
              : <ActionForm action={setInspectionStatus} submitLabel="Mark complete">
                  <input type="hidden" name="id" value={insp.id} />
                  <input type="hidden" name="status" value="completed" />
                </ActionForm>}
          </Card>
          <Card title="Details">
            <ActionForm action={updateInspection} submitLabel="Save details">
              <input type="hidden" name="id" value={insp.id} />
              <div className="grid grid-cols-2 gap-3">
                <Field label="Date"><Input name="inspection_date" type="date" required defaultValue={insp.inspection_date} /></Field>
                <Field label="Inspector"><Input name="inspector_name" maxLength={120} defaultValue={insp.inspector_name ?? ""} /></Field>
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="tenant_present" defaultChecked={insp.tenant_present} /> Tenant was present</label>
              <Field label="Overall notes"><Textarea name="notes" maxLength={8000} defaultValue={insp.notes ?? ""} /></Field>
            </ActionForm>
          </Card>
          {!done && (
            <Card title="Add an item">
              <ActionForm action={addInspectionItem} submitLabel="Add item">
                <input type="hidden" name="inspection_id" value={insp.id} />
                <Field label="Area"><Input name="area" required maxLength={80} list="areas" placeholder="e.g. Garage" /></Field>
                <datalist id="areas">{[...new Set(items.map((i) => i.area))].map((a) => <option key={a} value={a} />)}</datalist>
                <Field label="Item"><Input name="item" required maxLength={120} placeholder="e.g. Garage door opener" /></Field>
              </ActionForm>
            </Card>
          )}
          <p className="text-sm"><RemoveButton action={deleteInspection} id={insp.id} label="this inspection" /></p>
        </div>
      </div>
    </>
  );
}
