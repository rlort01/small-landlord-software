import { io } from "next/cache";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { PhotoUploader } from "@/components/photo-uploader";
import { Badge, Card, EmptyState, Field, Input, PageHeader, Select, Stat, Table, Td } from "@/components/ui";
import { addUpdate, recordCost, updateRequest } from "@/lib/actions/maintenance";
import { requireWorkspace } from "@/lib/auth";
import { money, shortDate, todayIso } from "@/lib/format";
import { CATEGORIES, CATEGORY_EXPENSE_KEY, PRIORITIES, STATUSES, ageDays, isOpen, priorityTone } from "@/lib/maintenance";

export default function RequestPage({ params }: PageProps<"/app/maintenance/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Request params={params} />
    </Suspense>
  );
}

const textarea = "w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900";

async function Request({ params }: { params: PageProps<"/app/maintenance/[id]">["params"] }) {
  const { id } = await params;
  const { supabase, workspace } = await requireWorkspace();
  await io();
  const today = todayIso(workspace.time_zone);
  const { data: r } = await supabase.from("maintenance_requests")
    .select(`id, entity_id, title, description, category, priority, status, created_at, scheduled_for, completed_on, entry_permitted,
             property_id, unit_id, lease_id, vendor_id, reported_by_tenant_id,
             properties(name), units(label), vendors(name, phone, email), tenants(id, first_name, last_name)`)
    .eq("id", id).maybeSingle();
  if (!r) notFound();

  const [updates, photos, bills, expenses, vendors, accounts, leaseTenants] = await Promise.all([
    supabase.from("maintenance_updates").select("id, body, visible_to_tenant, created_at").eq("request_id", id).order("created_at"),
    supabase.from("maintenance_photos").select("id, storage_path, created_at").eq("request_id", id).order("created_at"),
    supabase.from("bills").select("id, payee, bill_date, amount_cents, status, paid_on").eq("maintenance_request_id", id).neq("status", "void"),
    supabase.from("ledger_lines").select("id, entry_date, description, debit_cents, account_name")
      .eq("source_type", "expense").eq("source_id", id).eq("account_type", "expense").eq("is_reversed", false),
    supabase.from("vendors").select("id, name, trade").is("archived_at", null).order("name"),
    supabase.from("gl_account_balances").select("gl_account_id, code, name, account_type, system_key").eq("entity_id", r.entity_id).order("code"),
    r.lease_id
      ? supabase.from("lease_tenants").select("tenants(id, first_name, last_name, phone, email)").eq("lease_id", r.lease_id)
      : Promise.resolve({ data: [] }),
  ]);
  const banks = (await supabase.from("gl_accounts").select("id, code, name").eq("entity_id", r.entity_id).eq("is_bank_account", true).is("archived_at", null).order("code")).data ?? [];
  const expenseAccounts = (accounts.data ?? []).filter((a) => a.account_type === "expense");
  const defaultExpense = expenseAccounts.find((a) => a.system_key === CATEGORY_EXPENSE_KEY[r.category as keyof typeof CATEGORY_EXPENSE_KEY])?.gl_account_id;
  const signed = photos.data?.length
    ? (await supabase.storage.from("maintenance-photos").createSignedUrls(photos.data.map((p) => p.storage_path), 3600)).data ?? []
    : [];
  const totalCost = (bills.data ?? []).reduce((s, b) => s + Number(b.amount_cents), 0)
    + (expenses.data ?? []).reduce((s, l) => s + Number(l.debit_cents), 0);

  const property = r.properties as unknown as { name: string };
  const unit = r.units as unknown as { label: string } | null;
  const vendor = r.vendors as unknown as { name: string; phone: string | null; email: string | null } | null;
  const reporter = r.tenants as unknown as { id: string; first_name: string; last_name: string } | null;
  const residents = ((leaseTenants.data ?? []) as unknown as { tenants: { id: string; first_name: string; last_name: string; phone: string | null } }[]).map((lt) => lt.tenants);

  return (
    <>
      <PageHeader
        title={r.title}
        description={`${CATEGORIES[r.category as keyof typeof CATEGORIES]} · opened ${shortDate(r.created_at, workspace.time_zone)}${reporter ? ` by ${reporter.first_name} ${reporter.last_name}` : ""}`}
        action={<Link className="text-sm text-brand-700 hover:underline" href="/app/maintenance">All requests</Link>}
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <Stat label="Status" value={STATUSES[r.status as keyof typeof STATUSES]} hint={r.status === "scheduled" && r.scheduled_for ? shortDate(r.scheduled_for) : r.completed_on ? `Done ${shortDate(r.completed_on)}` : undefined} />
        <Stat label="Where" value={`${property.name}${unit ? ` · ${unit.label}` : ""}`} href={r.unit_id ? `/app/units/${r.unit_id}` : `/app/properties/${r.property_id}`} />
        <Stat label="Vendor" value={vendor?.name ?? "Not assigned"} hint={vendor?.phone ?? undefined} href={r.vendor_id ? `/app/vendors/${r.vendor_id}` : undefined} />
        <Stat label="Cost so far" value={money(totalCost)} hint={`${ageDays(r.created_at, r.completed_on ?? today)} days ${isOpen(r.status) ? "open" : "to complete"}`} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Details">
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap gap-2">
                <Badge tone={priorityTone(r.priority)}>{PRIORITIES[r.priority as keyof typeof PRIORITIES]} priority</Badge>
                <Badge tone={r.entry_permitted ? "green" : "zinc"}>{r.entry_permitted ? "Entry permitted" : "Call before entering"}</Badge>
              </div>
              {r.description ? <p className="whitespace-pre-wrap">{r.description}</p> : <p className="text-zinc-500">No details given.</p>}
              {residents.length > 0 && (
                <p className="text-zinc-600">
                  Tenant{residents.length > 1 ? "s" : ""}:{" "}
                  {residents.map((t, i) => (
                    <span key={t.id}>{i > 0 && ", "}<Link className="hover:underline" href={`/app/tenants/${t.id}`}>{t.first_name} {t.last_name}</Link>{t.phone ? ` (${t.phone})` : ""}</span>
                  ))}
                </p>
              )}
            </div>
          </Card>

          <Card title="Photos">
            {signed.length === 0 ? <p className="mb-3 text-sm text-zinc-500">No photos yet.</p> : (
              <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {signed.map((s) => s.signedUrl && (
                  <a key={s.path} href={s.signedUrl} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-md border border-line dark:border-zinc-800">
                    {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URLs from private storage */}
                    <img src={s.signedUrl} alt="Maintenance photo" className="aspect-square w-full object-cover" />
                  </a>
                ))}
              </div>
            )}
            <PhotoUploader workspaceId={workspace.id} requestId={r.id} />
          </Card>

          <Card title="Costs">
            <Table head={["Date", "What", "How", "Amount"]} empty={totalCost === 0 && <EmptyState>No costs recorded yet.</EmptyState>}>
              {(bills.data ?? []).map((b) => (
                <tr key={b.id}>
                  <Td>{shortDate(b.bill_date)}</Td>
                  <Td>{b.payee}</Td>
                  <Td><Link className="hover:underline" href={`/app/accounting/bills?entity=${r.entity_id}`}>{b.status === "paid" ? `Bill, paid ${shortDate(b.paid_on)}` : "Bill, unpaid"}</Link></Td>
                  <Td className="tabular-nums">{money(b.amount_cents)}</Td>
                </tr>
              ))}
              {(expenses.data ?? []).map((l) => (
                <tr key={l.id}>
                  <Td>{shortDate(l.entry_date)}</Td>
                  <Td>{l.account_name}</Td>
                  <Td><Link className="hover:underline" href={`/app/accounting/transactions?entity=${r.entity_id}`}>Paid</Link></Td>
                  <Td className="tabular-nums">{money(l.debit_cents)}</Td>
                </tr>
              ))}
            </Table>
          </Card>

          <Card title="Activity">
            <ol className="mb-4 space-y-3 text-sm">
              <li className="text-zinc-500">{shortDate(r.created_at, workspace.time_zone)} · Request opened</li>
              {(updates.data ?? []).map((u) => (
                <li key={u.id}>
                  <span className="text-zinc-500">{shortDate(u.created_at, workspace.time_zone)} · </span>
                  <span className="whitespace-pre-wrap">{u.body}</span>
                  {!u.visible_to_tenant && <span className="ml-2 text-xs text-zinc-400">(owner only)</span>}
                </li>
              ))}
            </ol>
            <ActionForm action={addUpdate} submitLabel="Add note">
              <input type="hidden" name="id" value={r.id} />
              <textarea name="note" required rows={2} maxLength={4000} className={textarea} placeholder="Called plumber, coming Thursday 9 to 11" />
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="visible_to_tenant" defaultChecked /> Tenant can see this note</label>
            </ActionForm>
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Update">
            <ActionForm action={updateRequest} submitLabel="Save">
              <input type="hidden" name="id" value={r.id} />
              <Field label="Status">
                <Select name="status" defaultValue={r.status}>
                  {Object.entries(STATUSES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              </Field>
              <Field label="Priority">
                <Select name="priority" defaultValue={r.priority}>
                  {Object.entries(PRIORITIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              </Field>
              <Field label="Vendor">
                <Select name="vendor_id" defaultValue={r.vendor_id ?? ""}>
                  <option value="">Not assigned</option>
                  {(vendors.data ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}{v.trade ? ` · ${v.trade}` : ""}</option>)}
                </Select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Scheduled for"><Input name="scheduled_for" type="date" defaultValue={r.scheduled_for ?? ""} /></Field>
                <Field label="Completed on"><Input name="completed_on" type="date" defaultValue={r.completed_on ?? ""} /></Field>
              </div>
              <Field label="Note (optional)"><textarea name="note" rows={2} maxLength={4000} className={textarea} /></Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="visible_to_tenant" defaultChecked /> Tenant can see the note</label>
            </ActionForm>
          </Card>

          <Card title="Record a cost">
            <ActionForm action={recordCost} submitLabel="Record cost">
              <input type="hidden" name="id" value={r.id} />
              <Field label="Amount"><Input name="amount" required inputMode="decimal" placeholder="0.00" /></Field>
              <Field label="Date"><Input name="date" type="date" required defaultValue={today} /></Field>
              <Field label="Category">
                <Select name="expense_account_id" required defaultValue={defaultExpense}>
                  {expenseAccounts.map((a) => <option key={a.gl_account_id} value={a.gl_account_id}>{a.code} · {a.name}</option>)}
                </Select>
              </Field>
              <Field label="How">
                <Select name="how" defaultValue="paid">
                  <option value="paid">Already paid</option>
                  <option value="bill">Bill to pay later</option>
                </Select>
              </Field>
              <Field label="Paid from" hint="For costs already paid.">
                <Select name="bank_account_id" defaultValue={banks[0]?.id}>
                  {banks.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}
                </Select>
              </Field>
              <Field label="Bill due date" hint="For bills."><Input name="due_date" type="date" /></Field>
              {!r.vendor_id && <Field label="Bill from" hint="Assign a vendor above to skip this."><Input name="payee" maxLength={120} /></Field>}
            </ActionForm>
          </Card>
        </div>
      </div>
    </>
  );
}
