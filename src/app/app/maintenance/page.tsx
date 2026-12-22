import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, EmptyState, Field, Input, PageHeader, Select, Stat, Table, Td } from "@/components/ui";
import { createRequest } from "@/lib/actions/maintenance";
import { requireWorkspace } from "@/lib/auth";
import { money, shortDate, todayIso } from "@/lib/format";
import { CATEGORIES, PRIORITIES, STATUSES, ageDays, isOpen, priorityTone } from "@/lib/maintenance";

const FILTERS = { open: "Open", emergency: "Urgent", unassigned: "No vendor", completed: "Completed", all: "All" } as const;
type Filter = keyof typeof FILTERS;

export default function MaintenancePage({ searchParams }: PageProps<"/app/maintenance">) {
  return (
    <>
      <PageHeader title="Maintenance" description="Track every repair from request to paid, with photos, the vendor and what it cost." />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><RequestList searchParams={searchParams} /></Suspense>
        </div>
        <Card title="New request">
          <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><NewRequest searchParams={searchParams} /></Suspense>
        </Card>
      </div>
    </>
  );
}

async function RequestList({ searchParams }: { searchParams: PageProps<"/app/maintenance">["searchParams"] }) {
  const sp = await searchParams;
  const filter: Filter = typeof sp.filter === "string" && sp.filter in FILTERS ? (sp.filter as Filter) : "open";
  const propertyFilter = typeof sp.property === "string" ? sp.property : undefined;
  const vendorFilter = typeof sp.vendor === "string" ? sp.vendor : undefined;
  const { supabase, workspace } = await requireWorkspace();
  await io();
  const today = todayIso(workspace.time_zone);

  let q = supabase.from("maintenance_requests")
    .select("id, title, category, priority, status, created_at, completed_on, scheduled_for, property_id, vendor_id, properties(name), units(label), vendors(name)")
    .order("created_at", { ascending: false }).limit(300);
  if (propertyFilter) q = q.eq("property_id", propertyFilter);
  if (vendorFilter) q = q.eq("vendor_id", vendorFilter);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const all = data ?? [];
  const ids = all.map((r) => r.id);
  const [bills, expenses] = ids.length ? await Promise.all([
    supabase.from("bills").select("maintenance_request_id, amount_cents").in("maintenance_request_id", ids).neq("status", "void"),
    supabase.from("ledger_lines").select("source_id, debit_cents").eq("source_type", "expense").eq("account_type", "expense").eq("is_reversed", false).in("source_id", ids),
  ]) : [{ data: [] }, { data: [] }];
  const cost = new Map<string, number>();
  for (const b of bills.data ?? []) cost.set(b.maintenance_request_id!, (cost.get(b.maintenance_request_id!) ?? 0) + Number(b.amount_cents));
  for (const l of expenses.data ?? []) cost.set(l.source_id!, (cost.get(l.source_id!) ?? 0) + Number(l.debit_cents));

  const match = (r: (typeof all)[number], f: Filter) =>
    f === "all" ? true
    : f === "completed" ? r.status === "completed"
    : f === "emergency" ? isOpen(r.status) && (r.priority === "emergency" || r.priority === "high")
    : f === "unassigned" ? isOpen(r.status) && !r.vendor_id
    : isOpen(r.status);
  const shown = all.filter((r) => match(r, filter));
  const open = all.filter((r) => isOpen(r.status));
  const year = today.slice(0, 4);
  const spentYtd = all.filter((r) => r.created_at.slice(0, 4) === year).reduce((s, r) => s + (cost.get(r.id) ?? 0), 0);
  const href = (f: Filter) => `/app/maintenance?${new URLSearchParams({ filter: f, ...(propertyFilter ? { property: propertyFilter } : {}), ...(vendorFilter ? { vendor: vendorFilter } : {}) })}`;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-4">
        <Stat label="Open requests" value={open.length} href={href("open")} />
        <Stat label="Urgent" value={all.filter((r) => match(r, "emergency")).length} hint="Emergency or high" href={href("emergency")} />
        <Stat label="No vendor yet" value={all.filter((r) => match(r, "unassigned")).length} href={href("unassigned")} />
        <Stat label={`Repair costs ${year}`} value={money(spentYtd)} href={href("all")} />
      </div>
      <Card>
        <div className="mb-4 flex flex-wrap gap-2 text-sm">
          {(Object.keys(FILTERS) as Filter[]).map((f) => (
            <Link key={f} href={href(f)} className={`rounded-full border px-3 py-1 ${f === filter ? "border-brand-700 bg-brand-50 text-brand-800 dark:bg-brand-950 dark:text-brand-200" : "border-zinc-300 text-zinc-600 dark:border-zinc-700"}`}>
              {FILTERS[f]} ({all.filter((r) => match(r, f)).length})
            </Link>
          ))}
          {(propertyFilter || vendorFilter) && <Link href={`/app/maintenance?filter=${filter}`} className="px-2 py-1 text-brand-700 hover:underline">Clear filter</Link>}
        </div>
        <Table head={["Request", "Where", "Priority", "Status", "Vendor", "Age", "Cost"]}
          empty={!shown.length && <EmptyState>{filter === "open" ? "No open requests. Nice." : "Nothing here."}</EmptyState>}>
          {shown.map((r) => (
            <tr key={r.id}>
              <Td>
                <Link className="font-medium hover:underline" href={`/app/maintenance/${r.id}`}>{r.title}</Link>
                <div className="text-xs text-zinc-500">{CATEGORIES[r.category as keyof typeof CATEGORIES]}</div>
              </Td>
              <Td>
                <Link className="hover:underline" href={`/app/properties/${r.property_id}`}>{(r.properties as unknown as { name: string }).name}</Link>
                {r.units && <span className="text-zinc-500"> · {(r.units as unknown as { label: string }).label}</span>}
              </Td>
              <Td><Badge tone={priorityTone(r.priority)}>{PRIORITIES[r.priority as keyof typeof PRIORITIES]}</Badge></Td>
              <Td>{STATUSES[r.status as keyof typeof STATUSES]}{r.status === "scheduled" && r.scheduled_for ? <div className="text-xs text-zinc-500">{shortDate(r.scheduled_for)}</div> : null}</Td>
              <Td>{r.vendor_id ? <Link className="hover:underline" href={`/app/vendors/${r.vendor_id}`}>{(r.vendors as unknown as { name: string }).name}</Link> : <span className="text-zinc-400">—</span>}</Td>
              <Td className="tabular-nums text-zinc-500">{ageDays(r.created_at, r.completed_on ?? today)}d</Td>
              <Td className="tabular-nums">{cost.get(r.id) ? money(cost.get(r.id)) : "—"}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}

async function NewRequest({ searchParams }: { searchParams: PageProps<"/app/maintenance">["searchParams"] }) {
  const sp = await searchParams;
  const preUnit = typeof sp.unit === "string" ? sp.unit : "";
  const { supabase } = await requireWorkspace();
  const [{ data: units }, { data: vendors }] = await Promise.all([
    supabase.from("rent_roll").select("unit_id, unit_label, property_name, tenant_names").order("property_name").order("unit_label"),
    supabase.from("vendors").select("id, name, trade").is("archived_at", null).order("name"),
  ]);
  return (
    <ActionForm action={createRequest} submitLabel="Create request">
      <Field label="Unit">
        <Select name="unit_id" required defaultValue={preUnit}>
          <option value="" disabled>Choose a unit</option>
          {(units ?? []).map((u) => (
            <option key={u.unit_id} value={u.unit_id}>{u.property_name} · {u.unit_label}{u.tenant_names ? ` (${u.tenant_names})` : ""}</option>
          ))}
        </Select>
      </Field>
      <Field label="What's wrong?"><Input name="title" required maxLength={120} placeholder="Kitchen sink is leaking" /></Field>
      <Field label="Details">
        <textarea name="description" rows={3} maxLength={4000} className="w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Category">
          <Select name="category" defaultValue="general">
            {Object.entries(CATEGORIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </Field>
        <Field label="Priority">
          <Select name="priority" defaultValue="normal">
            {Object.entries(PRIORITIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </Field>
      </div>
      <Field label="Vendor">
        <Select name="vendor_id" defaultValue="">
          <option value="">Assign later</option>
          {(vendors ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}{v.trade ? ` · ${v.trade}` : ""}</option>)}
        </Select>
      </Field>
      <Field label="Scheduled for"><Input name="scheduled_for" type="date" /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="entry_permitted" /> Tenant allows entry if not home</label>
      <p className="text-xs text-zinc-500">You can add photos after the request is created.</p>
    </ActionForm>
  );
}
