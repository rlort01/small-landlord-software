import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Badge, Card, EmptyState, PageHeader, Table, Td } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { FEATURES } from "@/lib/features";
import { money, shortDate } from "@/lib/format";
import { CHARGE_LABEL, SCREENING_STATUS_LABEL } from "@/lib/screening";

export default function ScreeningPage() {
  if (!FEATURES.screening) notFound();
  return (
    <>
      <PageHeader title="Tenant screening" description="Every screening you've ordered. Order a new one from an applicant's page under Applications." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Screening /></Suspense>
    </>
  );
}

async function Screening() {
  const { supabase, workspace } = await requireWorkspace();
  const { data } = await supabase
    .from("screening_requests")
    .select("id, applicant_name, application_id, tenant_id, status, charge_status, price_cents, credit_score, recommendation, requested_at, properties(name)")
    .order("requested_at", { ascending: false });
  return (
    <Card>
      <Table head={["Applicant", "Property", "Ordered", "Price", "Payment", "Status", "Result"]} empty={!data?.length && <EmptyState>No screenings yet.</EmptyState>}>
        {(data ?? []).map((s) => (
          <tr key={s.id}>
            <Td>{s.application_id
              ? <Link className="font-medium hover:underline" href={`/app/applications/${s.application_id}`}>{s.applicant_name}</Link>
              : s.tenant_id ? <Link className="font-medium hover:underline" href={`/app/tenants/${s.tenant_id}`}>{s.applicant_name}</Link>
              : <span className="font-medium">{s.applicant_name}</span>}</Td>
            <Td>{(s.properties as unknown as { name: string } | null)?.name ?? "—"}</Td>
            <Td>{shortDate(s.requested_at, workspace.time_zone)}</Td>
            <Td>{s.price_cents != null ? money(s.price_cents) : "—"}</Td>
            <Td>{CHARGE_LABEL[s.charge_status] ?? s.charge_status}</Td>
            <Td>{SCREENING_STATUS_LABEL[s.status] ?? s.status}</Td>
            <Td>{s.credit_score ? <>{s.credit_score} <Badge tone={s.recommendation === "accept" ? "green" : s.recommendation === "decline" ? "red" : "amber"}>{s.recommendation}</Badge></> : "—"}</Td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}
