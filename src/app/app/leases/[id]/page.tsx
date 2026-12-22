import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { RemoveButton } from "@/components/archive-controls";
import { DocumentsCard } from "@/components/documents-card";
import { Badge, Card, EmptyState, Field, Input, PageHeader, Select, Stat, Table, Td } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { createLeaseDocument } from "@/lib/actions/esign";
import { endLease, recordPayment, syncLeaseCharges, updateDepositTracking } from "@/lib/actions/leases";
import { addCoTenant, addOccupant, removeOccupant } from "@/lib/actions/records";
import { daysUntil, depositReturnDeadline, RULE_LABELS, type StateRule } from "@/lib/compliance";
import { money, shortDate, todayIso } from "@/lib/format";
import { categoryLabel } from "@/lib/leases/template";

export default function LeasePage({ params }: PageProps<"/app/leases/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Lease params={params} />
    </Suspense>
  );
}

const SOURCE_LABELS: Record<string, string> = {
  rent_charge: "Rent", recurring_charge: "Charge", late_fee: "Late fee", payment: "Payment",
  deposit_charge: "Deposit", deposit_applied: "Deposit applied", deposit_refund: "Deposit settlement",
  adjustment: "Adjustment", reversal: "Reversal",
};

async function Lease({ params }: { params: PageProps<"/app/leases/[id]">["params"] }) {
  const { id } = await params;
  const { supabase, workspace } = await requireWorkspace();
  const { data: lease } = await supabase
    .from("leases")
    .select(`id, status, start_date, end_date, rent_cents, rent_due_day, deposit_cents, deposit_held_at, deposit_returned_on, move_out_date,
             units(id, label, properties(id, name, state)), lease_tenants(is_primary, tenants(id, first_name, last_name))`)
    .eq("id", id)
    .maybeSingle();
  if (!lease) notFound();

  const unitState = (lease.units as unknown as { properties: { state: string } }).properties.state;
  const [{ data: ledger }, { data: balance }, { data: docs }, { data: templates }, { data: occupants }, { data: payments }, { data: rules }, { data: acks }, { data: allTenants }] = await Promise.all([
    supabase.from("lease_ledger")
      .select("journal_entry_id, entry_date, source_type, description, charge_cents, payment_cents, balance_cents")
      .eq("lease_id", id)
      .order("entry_date")
      .order("balance_cents"),
    supabase.from("lease_balances").select("balance_due_cents, deposit_held_cents").eq("lease_id", id).maybeSingle(),
    supabase.from("lease_documents").select("id, title, status, sent_at, completed_at, created_at").eq("lease_id", id).order("created_at", { ascending: false }),
    supabase.from("lease_templates").select("id, name, state, category").is("archived_at", null).order("name"),
    supabase.from("lease_occupants").select("id, name, relationship, date_of_birth").eq("lease_id", id).order("created_at"),
    supabase.from("payments").select("id, amount_cents, method, provider, status, created_at, failure_reason").eq("lease_id", id).order("created_at", { ascending: false }).limit(20),
    supabase.from("state_rules").select("*").eq("state", unitState),
    supabase.from("compliance_acknowledgments").select("id, rule_key, message, acknowledged_at").eq("lease_id", id).order("acknowledged_at"),
    supabase.from("tenants").select("id, first_name, last_name").order("last_name"),
  ]);
  const today = todayIso();
  const moveOut = lease.move_out_date ?? (lease.status === "ended" ? lease.end_date : null);
  const returnBy = moveOut ? depositReturnDeadline(moveOut, (rules ?? []) as StateRule[]) : null;
  const returnDays = returnBy ? daysUntil(returnBy, today) : null;
  const onLease = new Set(((lease.lease_tenants ?? []) as unknown as { tenants: { id: string } }[]).map((x) => x.tenants.id));

  const unit = lease.units as unknown as { id: string; label: string; properties: { id: string; name: string } };
  const names = ((lease.lease_tenants ?? []) as unknown as { tenants: { id: string; first_name: string; last_name: string } }[])
    .map((lt) => `${lt.tenants.first_name} ${lt.tenants.last_name}`).join(", ");

  return (
    <>
      <PageHeader
        title={names || "Lease"}
        description={`${unit.properties.name} · ${unit.label} · ${shortDate(lease.start_date)} to ${lease.end_date ? shortDate(lease.end_date) : "month to month"}`}
        action={
          <div className="flex flex-wrap gap-4 text-sm">
            {((lease.lease_tenants ?? []) as unknown as { tenants: { id: string; first_name: string } }[]).map((lt) => (
              <Link key={lt.tenants.id} className="text-brand-700 hover:underline" href={`/app/tenants/${lt.tenants.id}`}>{lt.tenants.first_name}&apos;s profile</Link>
            ))}
            <Link className="text-brand-700 hover:underline" href={`/app/units/${unit.id}`}>Unit {unit.label}</Link>
            <Link className="text-brand-700 hover:underline" href={`/app/properties/${unit.properties.id}`}>{unit.properties.name}</Link>
          </div>
        }
      />
      {returnBy && !lease.deposit_returned_on && Number(balance?.deposit_held_cents ?? 0) > 0 && (
        <p className={`mb-4 rounded-md px-3 py-2 text-sm ${returnDays! < 0 ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900"}`}>
          {unitState} deposit deadline: return the deposit or send the itemized statement by <strong>{shortDate(returnBy)}</strong>
          {returnDays! < 0 ? ` (${-returnDays!} days overdue).` : ` (${returnDays} days left).`} Mark it returned below when done.
        </p>
      )}
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Balance due" value={money(balance?.balance_due_cents)} />
        <Stat label="Monthly rent" value={money(lease.rent_cents)} hint={`Due on day ${lease.rent_due_day}`} />
        <Stat label="Deposit held" value={money(balance?.deposit_held_cents)} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Tenant ledger" className="lg:col-span-2">
          <Table head={["Date", "Type", "Description", "Charge", "Payment", "Balance"]}
                 empty={!ledger?.length && <EmptyState>No activity yet.</EmptyState>}>
            {(ledger ?? []).map((l, i) => (
              <tr key={`${l.journal_entry_id}-${i}`}>
                <Td>{shortDate(l.entry_date)}</Td>
                <Td>{SOURCE_LABELS[l.source_type] ?? l.source_type}</Td>
                <Td>{l.description}</Td>
                <Td className="tabular-nums">{l.charge_cents ? money(l.charge_cents) : ""}</Td>
                <Td className="tabular-nums">{l.payment_cents ? money(l.payment_cents) : ""}</Td>
                <Td className="tabular-nums font-medium">{money(l.balance_cents)}</Td>
              </tr>
            ))}
          </Table>
        </Card>
        <div className="space-y-6">
          <Card title="Record a payment">
            <ActionForm action={recordPayment} submitLabel="Record payment">
              <input type="hidden" name="lease_id" value={lease.id} />
              <Field label="Amount"><Input name="amount" required inputMode="decimal" /></Field>
              <Field label="Date"><Input name="date" type="date" required defaultValue={todayIso()} /></Field>
              <Field label="Method">
                <Select name="method" defaultValue="check">
                  <option value="check">Check or bank transfer</option>
                  <option value="cash">Cash</option>
                </Select>
              </Field>
            </ActionForm>
          </Card>
          {lease.status === "active" && (
            <Card title="End lease (move-out)">
              <ActionForm action={endLease} submitLabel="End lease">
                <input type="hidden" name="lease_id" value={lease.id} />
                <Field label="Move-out date"><Input name="move_out_date" type="date" required defaultValue={lease.end_date ?? today} /></Field>
                <p className="text-xs text-zinc-500">Stops rent charges and starts the state&apos;s deposit-return countdown.</p>
              </ActionForm>
            </Card>
          )}
          <Card title="Rent charges">
            <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
              Rent and late fees post automatically every morning. Use this to post anything due right now.
            </p>
            <ActionForm action={syncLeaseCharges} submitLabel="Post charges due">
              <input type="hidden" name="lease_id" value={lease.id} />
            </ActionForm>
          </Card>
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="Lease documents and e-signatures">
          <Table head={["Document", "Created", "Status"]} empty={!docs?.length && <EmptyState>No documents yet.</EmptyState>}>
            {(docs ?? []).map((d) => (
              <tr key={d.id}>
                <Td><Link className="font-medium hover:underline" href={`/app/leases/${lease.id}/documents/${d.id}`}>{d.title}</Link></Td>
                <Td>{shortDate(d.created_at)}</Td>
                <Td><Badge tone={d.status === "signed" ? "green" : d.status === "sent" ? "amber" : "zinc"}>{d.status === "sent" ? "Awaiting signatures" : d.status}</Badge></Td>
              </tr>
            ))}
          </Table>
          {templates?.length ? (
            <ActionForm action={createLeaseDocument} submitLabel="Create document" className="mt-4 flex flex-wrap items-end gap-3">
              <input type="hidden" name="lease_id" value={lease.id} />
              <div className="min-w-56 flex-1">
                <Field label="From your template">
                  <Select name="template_id" required>
                    {templates.map((t) => <option key={t.id} value={t.id}>{t.name} ({categoryLabel(t.category)}{t.state ? `, ${t.state}` : ""})</option>)}
                  </Select>
                </Field>
              </div>
            </ActionForm>
          ) : (
            <p className="mt-4 text-sm text-zinc-600">You haven&apos;t written any templates yet.</p>
          )}
          <p className="mt-2 text-xs text-zinc-500">
            <Link className="text-brand-700 hover:underline" href="/app/templates">Your templates</Link> are yours alone: SkipPM provides no sample documents and no legal advice.
            Templates with your own fields: <Link className="text-brand-700 hover:underline" href="/app/forms">create from the Documents page</Link>.
          </p>
        </Card>

        <Card title={`Deposit and ${unitState} rules`}>
          <dl className="mb-4 grid grid-cols-2 gap-3 text-sm">
            <div><dt className="text-xs uppercase text-zinc-500">Deposit charged</dt><dd>{money(lease.deposit_cents)}</dd></div>
            <div><dt className="text-xs uppercase text-zinc-500">Held</dt><dd>{money(balance?.deposit_held_cents)}</dd></div>
            <div><dt className="text-xs uppercase text-zinc-500">Move-out</dt><dd>{moveOut ? shortDate(moveOut) : "—"}</dd></div>
            <div><dt className="text-xs uppercase text-zinc-500">Return by</dt><dd>{returnBy ? shortDate(returnBy) : moveOut ? "No state deadline on file" : "After move-out"}</dd></div>
          </dl>
          <ActionForm action={updateDepositTracking} submitLabel="Save deposit details">
            <input type="hidden" name="lease_id" value={lease.id} />
            <Field label="Where it's held"><Input name="deposit_held_at" maxLength={200} defaultValue={lease.deposit_held_at ?? ""} /></Field>
            <Field label="Returned or statement sent on"><Input name="deposit_returned_on" type="date" defaultValue={lease.deposit_returned_on ?? ""} /></Field>
          </ActionForm>
          {!!rules?.length && (
            <ul className="mt-4 space-y-2 text-sm">
              {(rules as StateRule[]).map((r) => (
                <li key={r.rule_key}><span className="font-medium">{RULE_LABELS[r.rule_key]}:</span> {r.summary} <span className="text-xs text-zinc-500">{r.citation}</span></li>
              ))}
            </ul>
          )}
          {!!acks?.length && (
            <div className="mt-4 rounded-md bg-amber-50 p-3 text-xs text-amber-900">
              <p className="font-medium">Overrides you acknowledged</p>
              {acks.map((a) => <p key={a.id}>{shortDate(a.acknowledged_at)}: {a.message}</p>)}
            </div>
          )}
          <p className="mt-3 text-xs text-zinc-500">General information, not legal advice. Cities can add their own rules; verify locally.</p>
        </Card>

        <Card title="Tenants and occupants">
          <ul className="mb-3 space-y-1 text-sm">
            {((lease.lease_tenants ?? []) as unknown as { is_primary: boolean; tenants: { id: string; first_name: string; last_name: string } }[]).map((lt) => (
              <li key={lt.tenants.id}><Link className="hover:underline" href={`/app/tenants/${lt.tenants.id}`}>{lt.tenants.first_name} {lt.tenants.last_name}</Link> <span className="text-zinc-500">· {lt.is_primary ? "primary tenant" : "co-tenant"}</span></li>
            ))}
            {(occupants ?? []).map((o) => (
              <li key={o.id} className="flex items-center justify-between">
                <span>{o.name} <span className="text-zinc-500">· occupant{o.relationship ? ` (${o.relationship})` : ""}{o.date_of_birth ? `, born ${shortDate(o.date_of_birth)}` : ""}</span></span>
                <RemoveButton action={removeOccupant} id={o.id} label={o.name} />
              </li>
            ))}
          </ul>
          <details>
            <summary className="cursor-pointer text-sm font-medium text-brand-700">Add a co-tenant (signs the lease)</summary>
            <ActionForm action={addCoTenant} submitLabel="Add co-tenant" className="mt-3 space-y-3">
              <input type="hidden" name="lease_id" value={lease.id} />
              <Field label="Existing tenant">
                <Select name="tenant_id" defaultValue="">
                  <option value="">New person (enter below)</option>
                  {(allTenants ?? []).filter((t) => !onLease.has(t.id)).map((t) => <option key={t.id} value={t.id}>{t.first_name} {t.last_name}</option>)}
                </Select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="First name"><Input name="first_name" maxLength={80} /></Field>
                <Field label="Last name"><Input name="last_name" maxLength={80} /></Field>
                <Field label="Email"><Input name="email" type="email" maxLength={200} /></Field>
                <Field label="Phone"><Input name="phone" maxLength={30} /></Field>
              </div>
            </ActionForm>
          </details>
          <details className="mt-3">
            <summary className="cursor-pointer text-sm font-medium text-brand-700">Add an occupant (lives there, doesn&apos;t sign)</summary>
            <ActionForm action={addOccupant} submitLabel="Add occupant" className="mt-3 grid grid-cols-2 gap-3">
              <input type="hidden" name="lease_id" value={lease.id} />
              <Field label="Name"><Input name="name" required maxLength={120} /></Field>
              <Field label="Relationship"><Input name="relationship" maxLength={60} placeholder="e.g. child" /></Field>
              <Field label="Date of birth"><Input name="date_of_birth" type="date" /></Field>
            </ActionForm>
          </details>
        </Card>

        <Card title="Online payments">
          <Table head={["Date", "Method", "Amount", "Status"]} empty={!payments?.length && <EmptyState>No online payments yet.</EmptyState>}>
            {(payments ?? []).map((p) => (
              <tr key={p.id}>
                <Td>{shortDate(p.created_at)}</Td>
                <Td>{p.method === "ach" ? "ACH" : "Card"}{p.provider === "sandbox" ? " (test)" : ""}</Td>
                <Td className="tabular-nums">{money(p.amount_cents)}</Td>
                <Td><Badge tone={p.status === "succeeded" ? "green" : p.status === "pending" || p.status === "processing" ? "amber" : "red"}>{p.status}</Badge></Td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
      <div className="mt-6">
        <DocumentsCard supabase={supabase} workspaceId={workspace.id} scope={{ leaseId: lease.id }} title="Lease files" allowShare />
      </div>
    </>
  );
}
