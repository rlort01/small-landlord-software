import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { CopyButton } from "@/components/copy-button";
import { Badge, Card, EmptyState, Field, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { createApplicationLink, setApplicationLinkOpen } from "@/lib/actions/applications";
import { STATUS_LABEL } from "@/lib/applications";
import { requireWorkspace } from "@/lib/auth";
import { appUrl } from "@/lib/integrations/email";
import { money, shortDate } from "@/lib/format";

export default function ApplicationsPage() {
  return (
    <>
      <PageHeader title="Applications" description="Share an application link in your listing. Applicants apply for free; you review, screen if you choose, and decide." />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Applications" className="lg:col-span-2">
          <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><ApplicationList /></Suspense>
        </Card>
        <div className="space-y-6">
          <Card title="New application link">
            <Suspense><NewLink /></Suspense>
          </Card>
          <Card title="Your links">
            <Suspense><Links /></Suspense>
          </Card>
        </div>
      </div>
    </>
  );
}

const tone = (s: string) => (s === "approved" ? "green" : s === "denied" ? "red" : s === "info_requested" ? "amber" : "zinc") as "green" | "red" | "amber" | "zinc";

async function ApplicationList() {
  const { supabase, workspace } = await requireWorkspace();
  const { data, error } = await supabase
    .from("rental_applications")
    .select("id, first_name, last_name, status, submitted_at, monthly_income_cents, properties(name), units(label), screening_requests(status, recommendation)")
    .order("submitted_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return (
    <Table head={["Applicant", "Unit", "Submitted", "Income", "Screening", "Status"]} empty={!data?.length && <EmptyState>No applications yet. Create a link and share it.</EmptyState>}>
      {(data ?? []).map((a) => {
        const scr = (a.screening_requests as unknown as { status: string; recommendation: string | null }[]).find((s) => s.status !== "canceled");
        return (
          <tr key={a.id}>
            <Td><Link className="font-medium hover:underline" href={`/app/applications/${a.id}`}>{a.first_name} {a.last_name}</Link></Td>
            <Td>{(a.properties as unknown as { name: string }).name}{a.units ? ` · ${(a.units as unknown as { label: string }).label}` : ""}</Td>
            <Td>{shortDate(a.submitted_at, workspace.time_zone)}</Td>
            <Td>{a.monthly_income_cents != null ? money(a.monthly_income_cents) : "—"}</Td>
            <Td>{scr ? (scr.recommendation ?? scr.status.replace("_", " ")) : "—"}</Td>
            <Td><Badge tone={tone(a.status)}>{STATUS_LABEL[a.status] ?? a.status}</Badge></Td>
          </tr>
        );
      })}
    </Table>
  );
}

async function NewLink() {
  const { supabase } = await requireWorkspace();
  const { data: units } = await supabase.from("rent_roll").select("unit_id, unit_label, property_name, is_vacant").order("property_name");
  return (
    <ActionForm action={createApplicationLink} submitLabel="Create link">
      <Field label="Unit">
        <Select name="unit_id" required>
          {(units ?? []).map((u) => <option key={u.unit_id} value={u.unit_id}>{u.property_name} · {u.unit_label}{u.is_vacant ? " (vacant)" : ""}</option>)}
        </Select>
      </Field>
      <Field label="Asking rent" hint="Shown to applicants. Defaults to the unit's market rent."><Input name="rent" inputMode="decimal" placeholder="1,650" /></Field>
      <Field label="Listing title (optional)"><Input name="title" maxLength={120} placeholder="Sunny 2BR near downtown" /></Field>
    </ActionForm>
  );
}

async function Links() {
  const { supabase, workspace } = await requireWorkspace();
  const { data } = await supabase
    .from("application_links")
    .select("id, token, title, rent_cents, is_open, created_at, properties(name), units(label)")
    .order("created_at", { ascending: false });
  if (!data?.length) return <p className="text-sm text-zinc-500">No links yet.</p>;
  const base = appUrl();
  return (
    <ul className="space-y-4">
      {data.map((l) => {
        const url = `${base}/apply/${l.token}`;
        return (
          <li key={l.id} className="text-sm">
            <p className="font-medium">{l.title ?? `${(l.properties as unknown as { name: string }).name}${l.units ? ` · ${(l.units as unknown as { label: string }).label}` : ""}`}</p>
            <p className="text-xs text-zinc-500">{l.rent_cents ? `${money(l.rent_cents)}/mo · ` : ""}{l.is_open ? "Open" : "Closed"} · {shortDate(l.created_at, workspace.time_zone)}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              {l.is_open && <CopyButton value={url} />}
              {l.is_open && <a href={url} target="_blank" className="text-xs text-brand-700 hover:underline">Preview</a>}
              <ActionForm action={setApplicationLinkOpen} submitLabel={l.is_open ? "Close link" : "Reopen"} className="inline">
                <input type="hidden" name="id" value={l.id} />
                <input type="hidden" name="open" value={l.is_open ? "false" : "true"} />
              </ActionForm>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
