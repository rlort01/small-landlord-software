import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { RestoreButton } from "@/components/archive-controls";
import { Badge, Card, EmptyState, PageHeader, Stat, Table, Td } from "@/components/ui";
import { createVendor, restoreVendor } from "@/lib/actions/vendors";
import { requireWorkspace } from "@/lib/auth";
import { money, todayIso } from "@/lib/format";
import { necThresholdCents } from "@/lib/vendors";
import { VendorFields } from "./fields";

export default function VendorsPage({ searchParams }: PageProps<"/app/vendors">) {
  return (
    <>
      <PageHeader title="Vendors" description="Your plumbers, handymen and other pros, with what you've paid them and their 1099 status." />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><VendorList searchParams={searchParams} /></Suspense>
        </div>
        <Card title="Add a vendor">
          <ActionForm action={createVendor} submitLabel="Add vendor">
            <VendorFields full={false} />
          </ActionForm>
        </Card>
      </div>
    </>
  );
}

async function VendorList({ searchParams }: { searchParams: PageProps<"/app/vendors">["searchParams"] }) {
  const sp = await searchParams;
  const { supabase, workspace } = await requireWorkspace();
  await io();
  const year = typeof sp.year === "string" && /^\d{4}$/.test(sp.year) ? Number(sp.year) : Number(todayIso(workspace.time_zone).slice(0, 4));
  const filter = sp.filter === "1099" ? "1099" : sp.filter === "missing_w9" ? "missing_w9" : "all";
  const threshold = necThresholdCents(year);

  const [{ data: vendors, error }, { data: totals }, { data: openBills }] = await Promise.all([
    supabase.from("vendors").select("id, name, trade, phone, email, is_1099_eligible, w9_received_at, archived_at").order("name"),
    supabase.from("vendor_1099_totals").select("vendor_id, paid_cents").eq("tax_year", year),
    supabase.from("bills").select("vendor_id, amount_cents").eq("status", "open").not("vendor_id", "is", null),
  ]);
  if (error) throw new Error(error.message);
  const paid = new Map((totals ?? []).map((t) => [t.vendor_id, Number(t.paid_cents)]));
  const owed = new Map<string, number>();
  for (const b of openBills ?? []) owed.set(b.vendor_id!, (owed.get(b.vendor_id!) ?? 0) + Number(b.amount_cents));

  const active = (vendors ?? []).filter((v) => !v.archived_at);
  const archived = (vendors ?? []).filter((v) => v.archived_at);
  const needs1099 = (vendors ?? []).filter((v) => v.is_1099_eligible && (paid.get(v.id) ?? 0) >= threshold);
  const missingW9 = needs1099.filter((v) => !v.w9_received_at);
  const shown = filter === "1099" ? needs1099 : filter === "missing_w9" ? missingW9 : active;
  const chip = (key: string, label: string, n: number) => (
    <Link href={`/app/vendors?${new URLSearchParams({ year: String(year), ...(key === "all" ? {} : { filter: key }) })}`}
      className={`rounded-full border px-3 py-1 ${filter === key ? "border-brand-700 bg-brand-50 text-brand-800 dark:bg-brand-950 dark:text-brand-200" : "border-zinc-300 text-zinc-600 dark:border-zinc-700"}`}>
      {label} ({n})
    </Link>
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label={`Paid to vendors ${year}`} value={money([...paid.values()].reduce((s, v) => s + v, 0))} href={`/app/vendors?year=${year}`} />
        <Stat label="1099s to file" value={needs1099.length} hint={`Paid ${money(threshold)} or more in ${year}`} href={`/app/vendors?year=${year}&filter=1099`} />
        <Stat label="W-9s missing" value={missingW9.length} hint="For vendors who need a 1099" href={`/app/vendors?year=${year}&filter=missing_w9`} />
      </div>
      <Card>
        <div className="mb-4 flex flex-wrap gap-2 text-sm">
          {chip("all", "All vendors", active.length)}
          {chip("1099", `Need 1099 for ${year}`, needs1099.length)}
          {chip("missing_w9", "Missing W-9", missingW9.length)}
        </div>
        <Table head={["Vendor", "Trade", "Contact", `Paid ${year}`, "Unpaid bills", "1099"]}
          empty={!shown.length && <EmptyState>{filter === "all" ? "No vendors yet. Add your first one." : "Nothing here."}</EmptyState>}>
          {shown.map((v) => {
            const p = paid.get(v.id) ?? 0;
            return (
              <tr key={v.id}>
                <Td><Link className="font-medium hover:underline" href={`/app/vendors/${v.id}`}>{v.name}</Link></Td>
                <Td className="text-zinc-500">{v.trade ?? "—"}</Td>
                <Td>{v.phone ? <a className="hover:underline" href={`tel:${v.phone}`}>{v.phone}</a> : v.email ? <a className="hover:underline" href={`mailto:${v.email}`}>{v.email}</a> : "—"}</Td>
                <Td className="tabular-nums"><Link className="hover:underline" href={`/app/vendors/${v.id}`}>{money(p)}</Link></Td>
                <Td className="tabular-nums">{owed.get(v.id) ? money(owed.get(v.id)) : "—"}</Td>
                <Td>{!v.is_1099_eligible ? <span className="text-xs text-zinc-400">Exempt</span>
                  : p >= threshold ? (v.w9_received_at ? <Badge tone="green">File 1099</Badge> : <Badge tone="red">Need W-9</Badge>)
                  : v.w9_received_at ? <Badge>W-9 on file</Badge> : <span className="text-xs text-zinc-400">Under {money(threshold)}</span>}</Td>
              </tr>
            );
          })}
        </Table>
        {archived.length > 0 && filter === "all" && (
          <div className="mt-6">
            <h3 className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">Archived</h3>
            <Table head={["Vendor", `Paid ${year}`, ""]}>
              {archived.map((v) => (
                <tr key={v.id}>
                  <Td className="text-zinc-500"><Link className="hover:underline" href={`/app/vendors/${v.id}`}>{v.name}</Link></Td>
                  <Td className="tabular-nums text-zinc-500">{money(paid.get(v.id) ?? 0)}</Td>
                  <Td className="text-right"><RestoreButton action={restoreVendor} id={v.id} /></Td>
                </tr>
              ))}
            </Table>
          </div>
        )}
      </Card>
    </div>
  );
}
