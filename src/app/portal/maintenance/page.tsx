import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, EmptyState, Field, Input, PageHeader, Select, Table, Td, Textarea } from "@/components/ui";
import { createTenantRequest } from "@/lib/actions/portal";
import { requireTenant } from "@/lib/auth";
import { shortDate } from "@/lib/format";
import { CATEGORIES, PRIORITIES, STATUSES, isOpen } from "@/lib/maintenance";

export default function PortalMaintenance({ searchParams }: PageProps<"/portal/maintenance">) {
  return (
    <>
      <PageHeader title="Maintenance" description="Report a problem and follow it to done. For fire, gas leaks or flooding, call 911 or your utility first." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <Requests searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Requests({ searchParams }: { searchParams: PageProps<"/portal/maintenance">["searchParams"] }) {
  const { lease } = await searchParams;
  const { supabase, leases } = await requireTenant();
  const timeZone = leases[0]?.time_zone;
  const active = leases.filter((l) => l.status === "active");
  const { data: requests } = await supabase.from("maintenance_requests")
    .select("id, title, status, priority, created_at, scheduled_for").order("created_at", { ascending: false });
  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <Card title="Your requests" className="lg:col-span-3">
        <Table head={["Request", "Opened", "Status"]} empty={!requests?.length && <EmptyState>No requests yet.</EmptyState>}>
          {(requests ?? []).map((r) => (
            <tr key={r.id}>
              <Td><Link className="font-medium hover:underline" href={`/portal/maintenance/${r.id}`}>{r.title}</Link></Td>
              <Td>{shortDate(r.created_at, timeZone)}</Td>
              <Td><Badge tone={isOpen(r.status) ? "amber" : "green"}>{STATUSES[r.status as keyof typeof STATUSES] ?? r.status}</Badge>
                {r.scheduled_for && isOpen(r.status) ? <span className="ml-2 text-xs text-zinc-500">{shortDate(r.scheduled_for)}</span> : null}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="New request" className="lg:col-span-2">
        {!active.length ? <p className="text-sm text-zinc-500">You need an active lease to submit a request.</p> : (
          <ActionForm action={createTenantRequest} submitLabel="Submit request">
            <Field label="Home">
              <Select name="lease_id" defaultValue={active.find((l) => l.lease_id === lease)?.lease_id ?? active[0].lease_id}>
                {active.map((l) => <option key={l.lease_id} value={l.lease_id}>{l.property_name} · {l.unit_label}</option>)}
              </Select>
            </Field>
            <Field label="What's wrong?"><Input name="title" required maxLength={120} placeholder="e.g. Kitchen sink is leaking" /></Field>
            <Field label="Details"><Textarea name="description" maxLength={4000} placeholder="Where, since when, anything you've tried" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Type">
                <Select name="category" defaultValue="general">
                  {Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </Field>
              <Field label="Urgency">
                <Select name="priority" defaultValue="normal">
                  {Object.entries(PRIORITIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="entry_permitted" /> OK to enter if I&apos;m not home</label>
            <p className="text-xs text-zinc-500">You can add photos on the next screen.</p>
          </ActionForm>
        )}
      </Card>
    </div>
  );
}
