import Link from "next/link";
import { notFound } from "next/navigation";
import { FEATURES } from "@/lib/features";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, EmptyState, Field, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { requestScreening } from "@/lib/actions/records";
import { requireWorkspace } from "@/lib/auth";
import { shortDate } from "@/lib/format";

export default function ScreeningPage() {
  if (!FEATURES.screening) notFound();
  return (
    <>
      <PageHeader title="Tenant screening" description="Credit, eviction and criminal background checks. Sandbox mode: results are sample data until a screening partner is connected." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Screening /></Suspense>
    </>
  );
}

async function Screening() {
  const { supabase } = await requireWorkspace();
  const [{ data }, { data: props }] = await Promise.all([
    supabase.from("screening_requests").select("id, applicant_name, applicant_email, tenant_id, status, credit_score, recommendation, summary, requested_at, properties(name)").order("requested_at", { ascending: false }),
    supabase.from("properties").select("id, name").is("archived_at", null).order("name"),
  ]);
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card title="Reports" className="lg:col-span-2">
        <Table head={["Applicant", "Property", "Date", "Score", "Result"]} empty={!data?.length && <EmptyState>No screenings yet.</EmptyState>}>
          {(data ?? []).map((s) => (
            <tr key={s.id}>
              <Td>{s.tenant_id ? <Link className="font-medium hover:underline" href={`/app/tenants/${s.tenant_id}`}>{s.applicant_name}</Link> : <span className="font-medium">{s.applicant_name}</span>}
                <p className="text-xs text-zinc-500">{s.summary}</p></Td>
              <Td>{(s.properties as unknown as { name: string } | null)?.name ?? "—"}</Td>
              <Td>{shortDate(s.requested_at)}</Td>
              <Td>{s.credit_score ?? "—"}</Td>
              <Td><Badge tone={s.recommendation === "accept" ? "green" : s.recommendation === "decline" ? "red" : "amber"}>{s.recommendation ?? s.status}</Badge></Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Screen an applicant">
        <ActionForm action={requestScreening} submitLabel="Run screening">
          <Field label="Applicant name"><Input name="applicant_name" required maxLength={120} /></Field>
          <Field label="Applicant email"><Input name="applicant_email" type="email" maxLength={200} /></Field>
          <Field label="Property">
            <Select name="property_id" defaultValue=""><option value="">—</option>{(props ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
          </Field>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="consent" className="mt-1" /> The applicant gave written permission for a screening report.</label>
          <p className="text-xs text-zinc-500">If you deny or add conditions based on a report, federal law requires an adverse action notice.</p>
        </ActionForm>
      </Card>
    </div>
  );
}
