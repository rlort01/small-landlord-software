import { io } from "next/cache";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { RemoveButton, RestoreButton } from "@/components/archive-controls";
import { Badge, Card, EmptyState, PageHeader, Stat, Table, Td } from "@/components/ui";
import { removeVendor, restoreVendor, updateVendor } from "@/lib/actions/vendors";
import { requireWorkspace } from "@/lib/auth";
import { money, shortDate, todayIso } from "@/lib/format";
import { STATUSES } from "@/lib/maintenance";
import { necThresholdCents } from "@/lib/vendors";
import { VendorFields } from "../fields";

export default function VendorPage({ params }: PageProps<"/app/vendors/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Vendor params={params} />
    </Suspense>
  );
}

async function Vendor({ params }: { params: PageProps<"/app/vendors/[id]">["params"] }) {
  const { id } = await params;
  const { supabase, workspace } = await requireWorkspace();
  await io();
  const year = Number(todayIso(workspace.time_zone).slice(0, 4));
  const { data: v } = await supabase.from("vendors").select("*").eq("id", id).maybeSingle();
  if (!v) notFound();

  const [{ data: totals }, { data: bills }, { data: lines }, { data: jobs }] = await Promise.all([
    supabase.from("vendor_1099_totals").select("tax_year, paid_cents").eq("vendor_id", id).order("tax_year", { ascending: false }),
    supabase.from("bills").select("id, entity_id, bill_date, due_date, amount_cents, status, paid_on, memo").eq("vendor_id", id).order("bill_date", { ascending: false }),
    supabase.from("ledger_lines")
      .select("id, entity_id, entry_date, description, account_name, debit_cents, credit_cents, property_id")
      .eq("vendor_id", id).eq("account_type", "expense").order("entry_date", { ascending: false }).limit(200),
    supabase.from("maintenance_requests").select("id, title, status, created_at, properties(name)").eq("vendor_id", id).order("created_at", { ascending: false }).limit(50),
  ]);
  const thisYear = Number((totals ?? []).find((t) => t.tax_year === year)?.paid_cents ?? 0);
  const open = (bills ?? []).filter((b) => b.status === "open");
  const threshold = necThresholdCents(year);
  const status = !v.is_1099_eligible ? "Exempt"
    : thisYear >= threshold ? (v.w9_received_at ? "File a 1099" : "Get a W-9")
    : v.w9_received_at ? "W-9 on file" : "W-9 not received";

  return (
    <>
      <PageHeader
        title={v.name}
        description={[v.trade, v.contact_name, v.phone, v.email].filter(Boolean).join(" · ") || "No contact details yet"}
        action={
          <div className="flex items-center gap-4 text-sm">
            {v.archived_at && <Badge>Archived</Badge>}
            {v.phone && <a className="text-brand-700 hover:underline" href={`tel:${v.phone}`}>Call</a>}
            {v.email && <a className="text-brand-700 hover:underline" href={`mailto:${v.email}`}>Email</a>}
            {v.archived_at ? <RestoreButton action={restoreVendor} id={v.id} /> : <RemoveButton action={removeVendor} id={v.id} label={v.name} />}
          </div>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label={`Paid in ${year}`} value={money(thisYear)} hint={`1099 threshold ${money(threshold)}`} />
        <Stat label="Unpaid bills" value={money(open.reduce((s, b) => s + Number(b.amount_cents), 0))} hint={`${open.length} open`}
          href={open[0] ? `/app/accounting/bills?entity=${open[0].entity_id}` : undefined} />
        <Stat label="1099 status" value={status} hint={v.w9_received_at ? `W-9 received ${shortDate(v.w9_received_at, workspace.time_zone)}` : undefined} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Maintenance jobs">
            <Table head={["Opened", "Job", "Property", "Status"]} empty={!jobs?.length && <EmptyState>No jobs assigned yet.</EmptyState>}>
              {(jobs ?? []).map((j) => (
                <tr key={j.id}>
                  <Td>{shortDate(j.created_at, workspace.time_zone)}</Td>
                  <Td><Link className="hover:underline" href={`/app/maintenance/${j.id}`}>{j.title}</Link></Td>
                  <Td className="text-zinc-500">{(j.properties as unknown as { name: string }).name}</Td>
                  <Td>{STATUSES[j.status as keyof typeof STATUSES]}</Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card title="Payments">
            <Table head={["Date", "Description", "Category", "Amount"]} empty={!lines?.length && <EmptyState>No payments recorded yet.</EmptyState>}>
              {(lines ?? []).map((l) => (
                <tr key={l.id}>
                  <Td>{shortDate(l.entry_date)}</Td>
                  <Td>{l.description ?? "—"}</Td>
                  <Td className="text-zinc-500">
                    <Link className="hover:underline" href={`/app/accounting/transactions?entity=${l.entity_id}&vendor=${v.id}`}>{l.account_name}</Link>
                  </Td>
                  <Td className="tabular-nums">{money(Number(l.debit_cents) - Number(l.credit_cents))}</Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card title="Bills">
            <Table head={["Bill date", "Due", "Amount", "Status"]} empty={!bills?.length && <EmptyState>No bills from this vendor.</EmptyState>}>
              {(bills ?? []).map((b) => (
                <tr key={b.id}>
                  <Td><Link className="hover:underline" href={`/app/accounting/bills?entity=${b.entity_id}`}>{shortDate(b.bill_date)}</Link></Td>
                  <Td>{shortDate(b.due_date)}</Td>
                  <Td className="tabular-nums">{money(b.amount_cents)}</Td>
                  <Td><Badge tone={b.status === "paid" ? "green" : "amber"}>{b.status === "paid" ? `Paid ${shortDate(b.paid_on)}` : "Unpaid"}</Badge></Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card title="Paid by year">
            <Table head={["Year", "Paid", "1099"]} empty={!totals?.length && <EmptyState>Nothing paid yet.</EmptyState>}>
              {(totals ?? []).map((t) => (
                <tr key={t.tax_year}>
                  <Td>{t.tax_year}</Td>
                  <Td className="tabular-nums">{money(t.paid_cents)}</Td>
                  <Td>{v.is_1099_eligible && Number(t.paid_cents) >= necThresholdCents(t.tax_year) ? <Badge tone="green">Required</Badge> : <span className="text-xs text-zinc-400">Not required</span>}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
        <Card title="Details">
          <ActionForm action={updateVendor} submitLabel="Save">
            <input type="hidden" name="id" value={v.id} />
            <VendorFields v={v} />
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
