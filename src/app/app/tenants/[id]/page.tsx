import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { type Message, MessageThread } from "@/components/message-thread";
import { sendOwnerMessage } from "@/lib/actions/messages";
import { ActionForm } from "@/components/action-form";
import { RemoveButton } from "@/components/archive-controls";
import { DocumentsCard } from "@/components/documents-card";
import { Badge, ButtonLink, Card, Detail, EmptyState, Field, Input, PageHeader, Select, Stat, Table, Td, Textarea } from "@/components/ui";
import { addPet, addVehicle, inviteToPortal, logCommunication, removePet, removeVehicle } from "@/lib/actions/records";
import { FEATURES } from "@/lib/features";
import { requireWorkspace } from "@/lib/auth";
import { dateTime, money, shortDate } from "@/lib/format";

export default function TenantPage({ params }: PageProps<"/app/tenants/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Tenant params={params} />
    </Suspense>
  );
}

type LeaseRow = {
  leases: {
    id: string; status: string; start_date: string; end_date: string | null; rent_cents: number;
    units: { id: string; label: string; properties: { id: string; name: string } };
  };
};

const ID_TYPES: Record<string, string> = { ssn: "SSN", itin: "ITIN", drivers_license: "Driver's license", passport: "Passport", other: "ID" };

async function Tenant({ params }: { params: PageProps<"/app/tenants/[id]">["params"] }) {
  const { id } = await params;
  const { supabase, workspace } = await requireWorkspace();
  const { data: t } = await supabase.from("tenants").select("*").eq("id", id).maybeSingle();
  if (!t) notFound();
  const { data } = await supabase.from("lease_tenants")
    .select("leases(id, status, start_date, end_date, rent_cents, units(id, label, properties(id, name)))")
    .eq("tenant_id", id);
  const leases = ((data ?? []) as unknown as LeaseRow[]).map((r) => r.leases)
    .sort((a, b) => b.start_date.localeCompare(a.start_date));
  const ids = leases.map((l) => l.id);
  const none = { data: [] as never[] };
  const [balances, ledger, online, vehicles, pets, comms, screenings] = await Promise.all([
    ids.length ? supabase.from("lease_balances").select("lease_id, balance_due_cents, deposit_held_cents").in("lease_id", ids) : none,
    ids.length ? supabase.from("lease_ledger").select("lease_id, journal_entry_id, entry_date, description, charge_cents, payment_cents, source_type")
      .in("lease_id", ids).order("entry_date", { ascending: false }).order("created_at", { ascending: false }).order("line_id", { ascending: false }).limit(100) : none,
    supabase.from("payments").select("id, amount_cents, fee_cents, method, provider, status, created_at, failure_reason").eq("tenant_id", id).order("created_at", { ascending: false }),
    supabase.from("tenant_vehicles").select("*").eq("tenant_id", id).order("created_at"),
    supabase.from("tenant_pets").select("*").eq("tenant_id", id).order("created_at"),
    supabase.from("communications").select("id, channel, direction, subject, body, occurred_at").eq("tenant_id", id).order("occurred_at", { ascending: false }).limit(50),
    supabase.from("screening_requests").select("id, status, credit_score, recommendation, summary, provider, requested_at").eq("tenant_id", id).order("requested_at", { ascending: false }),
  ]);
  const bal = new Map((balances.data ?? []).map((b) => [b.lease_id, b]));
  const active = leases.find((l) => l.status === "active");
  const owed = leases.reduce((s, l) => s + Math.max(0, Number(bal.get(l.id)?.balance_due_cents ?? 0)), 0);
  const paid = (ledger.data ?? []).filter((r) => Number(r.payment_cents) > 0);
  const charges = (ledger.data ?? []).filter((r) => Number(r.charge_cents) > 0);
  const totalPaid = paid.reduce((s, r) => s + Number(r.payment_cents), 0);
  const rentToIncome = active && t.monthly_income_cents ? Math.round((Number(t.monthly_income_cents) / active.rent_cents) * 10) / 10 : null;

  return (
    <>
      <PageHeader
        title={`${t.first_name} ${t.last_name}`}
        description={[t.email, t.phone].filter(Boolean).join(" · ") || "No contact details"}
        action={<ButtonLink variant="secondary" href={`/app/tenants/${t.id}/edit`}>Edit tenant</ButtonLink>}
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <Stat label="Lives at" value={active ? `${active.units.properties.name} · ${active.units.label}` : "No active lease"} href={active ? `/app/units/${active.units.id}` : undefined} />
        <Stat label="Balance due" value={money(owed)} href={active ? `/app/leases/${active.id}` : undefined} />
        <Stat label="Paid to date" value={money(totalPaid)} hint={`${paid.length} payment${paid.length === 1 ? "" : "s"}`} />
        <Stat label="Tenant portal" value={t.user_id ? "Active" : "Not set up"} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Profile" className="lg:col-span-2">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Detail label="Email">{t.email ? <a className="hover:underline" href={`mailto:${t.email}`}>{t.email}</a> : null}</Detail>
            <Detail label="Phone">{t.phone ? <a className="hover:underline" href={`tel:${t.phone}`}>{t.phone}</a> : null}</Detail>
            <Detail label="Alt. phone">{t.alt_phone}</Detail>
            <Detail label="Prefers">{t.preferred_contact}</Detail>
            <Detail label="Date of birth">{t.date_of_birth ? shortDate(t.date_of_birth) : null}</Detail>
            <Detail label="ID on file">{t.id_type ? `${ID_TYPES[t.id_type]} ••••${t.id_last4 ?? ""}` : null}</Detail>
            <Detail label="Employer">{[t.employer, t.job_title].filter(Boolean).join(", ")}</Detail>
            <Detail label="Employer phone">{t.employer_phone}</Detail>
            <Detail label="Monthly income">{t.monthly_income_cents != null ? `${money(t.monthly_income_cents)}${rentToIncome ? ` (${rentToIncome}× rent)` : ""}` : null}</Detail>
            <Detail label="Employed since">{t.employment_start ? shortDate(t.employment_start) : null}</Detail>
            <Detail label="Emergency contact">{t.emergency_name ? `${t.emergency_name}${t.emergency_relationship ? ` (${t.emergency_relationship})` : ""}` : null}</Detail>
            <Detail label="Emergency phone">{t.emergency_phone}</Detail>
            <Detail label="Forwarding address">{t.forwarding_address}</Detail>
          </dl>
          {t.notes && <p className="mt-4 whitespace-pre-wrap text-sm text-zinc-700 dark:text-zinc-300">{t.notes}</p>}
        </Card>
        <Card title="Resident portal">
          {t.user_id ? <p className="text-sm">{t.first_name} has an active portal account and can pay, request maintenance and sign documents online.</p> : (
            <ActionForm action={inviteToPortal} submitLabel="Invite to portal">
              <input type="hidden" name="tenant_id" value={t.id} />
              <p className="text-sm text-zinc-600">{t.email ? `Sends an invite to ${t.email}. They sign up with that email and get linked to their lease automatically.` : "Add an email address first."}</p>
            </ActionForm>
          )}
        </Card>
      </div>

      <Card title="Messages" className="mt-6 scroll-mt-6">
        <div id="messages" />
        <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Messages tenantId={t.id} name={t.first_name} hasPortal={!!t.user_id} /></Suspense>
      </Card>

      <Card title="Leases" className="mt-6">
        <Table head={["Unit", "Start", "End", "Rent", "Balance", "Status"]} empty={!leases.length && <EmptyState>No leases yet.</EmptyState>}>
          {leases.map((l) => (
            <tr key={l.id}>
              <Td>
                <Link className="hover:underline" href={`/app/properties/${l.units.properties.id}`}>{l.units.properties.name}</Link>{" · "}
                <Link className="hover:underline" href={`/app/units/${l.units.id}`}>{l.units.label}</Link>
              </Td>
              <Td>{shortDate(l.start_date)}</Td>
              <Td>{l.end_date ? shortDate(l.end_date) : "Month to month"}</Td>
              <Td className="tabular-nums"><Link className="hover:underline" href={`/app/leases/${l.id}`}>{money(l.rent_cents)}</Link></Td>
              <Td className="tabular-nums"><Link className="hover:underline" href={`/app/leases/${l.id}`}>{money(bal.get(l.id)?.balance_due_cents)}</Link></Td>
              <Td><Badge tone={l.status === "active" ? "green" : "zinc"}>{l.status}</Badge></Td>
            </tr>
          ))}
        </Table>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="Payment history">
          <Table head={["Date", "Description", "Amount"]} empty={!paid.length && <EmptyState>No payments yet.</EmptyState>}>
            {paid.slice(0, 24).map((r, i) => (
              <tr key={`${r.journal_entry_id}-${i}`}>
                <Td>{shortDate(r.entry_date)}</Td>
                <Td>{r.description}</Td>
                <Td className="tabular-nums">{money(r.payment_cents)}</Td>
              </tr>
            ))}
          </Table>
          {!!online.data?.length && (
            <>
              <h3 className="mb-2 mt-6 text-sm font-semibold">Online payments</h3>
              <Table head={["Date", "Method", "Amount", "Status"]}>
                {online.data.map((p) => (
                  <tr key={p.id}>
                    <Td>{shortDate(p.created_at, workspace.time_zone)}</Td>
                    <Td>{p.method === "ach" ? "ACH" : "Card"}{p.provider === "sandbox" ? " (test)" : ""}</Td>
                    <Td className="tabular-nums">{money(p.amount_cents)}</Td>
                    <Td><Badge tone={p.status === "succeeded" ? "green" : p.status === "pending" ? "amber" : "red"}>{p.status}</Badge>{p.failure_reason ? <span className="ml-2 text-xs text-zinc-500">{p.failure_reason}</span> : null}</Td>
                  </tr>
                ))}
              </Table>
            </>
          )}
        </Card>
        <Card title="Charges">
          <Table head={["Date", "Description", "Amount"]} empty={!charges.length && <EmptyState>No charges yet.</EmptyState>}>
            {charges.slice(0, 24).map((r, i) => (
              <tr key={`${r.journal_entry_id}-${i}`}>
                <Td>{shortDate(r.entry_date)}</Td>
                <Td>{r.description}</Td>
                <Td className="tabular-nums">{money(r.charge_cents)}</Td>
              </tr>
            ))}
          </Table>
        </Card>

        <Card title="Vehicles">
          <Table head={["Vehicle", "Plate", "Parking", ""]} empty={!vehicles.data?.length && <EmptyState>No vehicles.</EmptyState>}>
            {(vehicles.data ?? []).map((v) => (
              <tr key={v.id}>
                <Td>{[v.year, v.color, v.make, v.model].filter(Boolean).join(" ") || "—"}</Td>
                <Td>{v.plate ? `${v.plate}${v.plate_state ? ` (${v.plate_state})` : ""}` : "—"}</Td>
                <Td>{v.parking_spot ?? "—"}</Td>
                <Td className="text-right"><RemoveButton action={removeVehicle} id={v.id} label="vehicle" /></Td>
              </tr>
            ))}
          </Table>
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-medium text-brand-700">Add a vehicle</summary>
            <ActionForm action={addVehicle} submitLabel="Add vehicle" className="mt-3 grid grid-cols-2 gap-3">
              <input type="hidden" name="tenant_id" value={t.id} />
              <Field label="Make"><Input name="make" maxLength={40} /></Field>
              <Field label="Model"><Input name="model" maxLength={40} /></Field>
              <Field label="Year"><Input name="year" type="number" min={1900} max={2100} /></Field>
              <Field label="Color"><Input name="color" maxLength={30} /></Field>
              <Field label="Plate"><Input name="plate" maxLength={12} /></Field>
              <Field label="Plate state"><Input name="plate_state" maxLength={2} /></Field>
              <Field label="Parking spot"><Input name="parking_spot" maxLength={20} /></Field>
            </ActionForm>
          </details>
        </Card>
        <Card title="Pets">
          <Table head={["Pet", "Breed", "Weight", ""]} empty={!pets.data?.length && <EmptyState>No pets.</EmptyState>}>
            {(pets.data ?? []).map((p) => (
              <tr key={p.id}>
                <Td><span className="capitalize">{p.kind}</span>{p.name ? ` · ${p.name}` : ""}{p.is_assistance_animal && <span className="ml-2"><Badge tone="amber">Assistance animal</Badge></span>}</Td>
                <Td>{p.breed ?? "—"}</Td>
                <Td>{p.weight_lbs != null ? `${p.weight_lbs} lb` : "—"}</Td>
                <Td className="text-right"><RemoveButton action={removePet} id={p.id} label="pet" /></Td>
              </tr>
            ))}
          </Table>
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-medium text-brand-700">Add a pet</summary>
            <ActionForm action={addPet} submitLabel="Add pet" className="mt-3 grid grid-cols-2 gap-3">
              <input type="hidden" name="tenant_id" value={t.id} />
              <Field label="Kind"><Select name="kind">{["dog", "cat", "bird", "fish", "reptile", "other"].map((k) => <option key={k} value={k}>{k}</option>)}</Select></Field>
              <Field label="Name"><Input name="name" maxLength={60} /></Field>
              <Field label="Breed"><Input name="breed" maxLength={60} /></Field>
              <Field label="Weight (lb)"><Input name="weight_lbs" inputMode="decimal" /></Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="vaccinated" /> Vaccinated</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="is_assistance_animal" /> Assistance animal (no pet fees)</label>
            </ActionForm>
          </details>
        </Card>

        {FEATURES.screening && <Card title="Screening">
          <Table head={["Date", "Score", "Result"]} empty={!screenings.data?.length && <EmptyState>No screening reports.</EmptyState>}>
            {(screenings.data ?? []).map((s) => (
              <tr key={s.id}>
                <Td>{shortDate(s.requested_at, workspace.time_zone)}</Td>
                <Td>{s.credit_score ?? "—"}</Td>
                <Td><Badge tone={s.recommendation === "accept" ? "green" : s.recommendation === "decline" ? "red" : "amber"}>{s.recommendation ?? s.status}</Badge>
                  <p className="mt-1 text-xs text-zinc-500">{s.summary}</p></Td>
              </tr>
            ))}
          </Table>
          <p className="mt-3 text-xs text-zinc-500">Screenings are ordered from a rental application under <Link className="text-brand-700 hover:underline" href="/app/applications">Applications</Link>.</p>
        </Card>}
        <Card title="Communication log">
          {!comms.data?.length ? <p className="mb-3 text-sm text-zinc-500">Nothing logged yet.</p> : (
            <ul className="mb-4 space-y-3">
              {comms.data.map((c) => (
                <li key={c.id} className="text-sm">
                  <p><span className="font-medium capitalize">{c.channel.replace("_", " ")}</span> <span className="text-zinc-500">· {c.direction} · {dateTime(c.occurred_at, workspace.time_zone)}</span></p>
                  {c.subject && <p className="font-medium">{c.subject}</p>}
                  {c.body && <p className="whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">{c.body}</p>}
                </li>
              ))}
            </ul>
          )}
          <details>
            <summary className="cursor-pointer text-sm font-medium text-brand-700">Log a call, email or visit</summary>
            <ActionForm action={logCommunication} submitLabel="Log it" className="mt-3 space-y-3">
              <input type="hidden" name="tenant_id" value={t.id} />
              <div className="grid grid-cols-2 gap-3">
                <Field label="How"><Select name="channel">{["call", "email", "text", "letter", "in_person", "portal", "other"].map((c) => <option key={c} value={c}>{c.replace("_", " ")}</option>)}</Select></Field>
                <Field label="Direction"><Select name="direction"><option value="outbound">I contacted them</option><option value="inbound">They contacted me</option></Select></Field>
              </div>
              <Field label="Subject"><Input name="subject" maxLength={200} /></Field>
              <Field label="Notes"><Textarea name="body" maxLength={8000} /></Field>
            </ActionForm>
          </details>
        </Card>
      </div>

      <div className="mt-6">
        <DocumentsCard supabase={supabase} workspace={workspace} scope={{ tenantId: t.id }} allowShare />
      </div>
    </>
  );
}

async function Messages({ tenantId, name, hasPortal }: { tenantId: string; name: string; hasPortal: boolean }) {
  const { supabase, workspace } = await requireWorkspace();
  const { data } = await supabase.from("messages").select("id, sender, body, created_at, read_at").eq("tenant_id", tenantId).order("created_at").limit(200);
  if (data?.some((m) => m.sender === "tenant" && !m.read_at)) await supabase.rpc("mark_messages_read", { p_tenant_id: tenantId });
  return (
    <>
      {!hasPortal && <p className="mb-3 text-sm text-amber-800">{name} hasn&apos;t joined the resident portal yet. They&apos;ll see your messages once they do; invite them above.</p>}
      <MessageThread messages={(data ?? []) as Message[]} me="owner" tenantId={tenantId} otherName={name} timeZone={workspace.time_zone} action={sendOwnerMessage} />
    </>
  );
}
