import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { Badge, ButtonLink, Card, Detail, Field, Input, PageHeader, Select, Table, Td, Textarea } from "@/components/ui";
import {
  approveApplication, cancelScreening, convertApplication, denyApplication, markNoticeDelivered, orderScreening,
  requestApplicationInfo, sendAdverseNotice,
} from "@/lib/actions/applications";
import { DENIAL_REASONS, STATUS_LABEL, needsAdverseNotice, type ApplicationDetails, type Row } from "@/lib/applications";
import { requireWorkspace } from "@/lib/auth";
import { FEATURES } from "@/lib/features";
import { dateTime, money, shortDate } from "@/lib/format";
import { CHARGE_LABEL, SCREENING_STATUS_LABEL } from "@/lib/screening";

export default function ApplicationPage({ params, searchParams }: PageProps<"/app/applications/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Application params={params} searchParams={searchParams} />
    </Suspense>
  );
}

function Rows({ rows, fields }: { rows?: Row[]; fields: [string, string][] }) {
  if (!rows?.length) return <p className="text-sm text-zinc-400">None listed.</p>;
  return (
    <Table head={fields.map(([, l]) => l)}>
      {rows.map((r, i) => <tr key={i}>{fields.map(([k]) => <Td key={k}>{r[k] ?? "—"}</Td>)}</tr>)}
    </Table>
  );
}

function Block({ row, labels }: { row?: Row; labels: Record<string, string> }) {
  if (!row) return <p className="text-sm text-zinc-400">Not provided.</p>;
  return <dl className="grid gap-3 sm:grid-cols-2">{Object.entries(labels).map(([k, l]) => <Detail key={k} label={l}>{row[k]}</Detail>)}</dl>;
}

function Sub({ title, children }: { title: string; children: ReactNode }) {
  return <div className="space-y-2"><h3 className="text-sm font-semibold">{title}</h3>{children}</div>;
}

async function Application({ params, searchParams }: Pick<PageProps<"/app/applications/[id]">, "params" | "searchParams">) {
  const { id } = await params;
  const { screening } = await searchParams;
  const { supabase, workspace } = await requireWorkspace();
  const { data: a } = await supabase
    .from("rental_applications")
    .select("*, properties(name, address_line1, city, state), units(label, market_rent_cents), application_links(rent_cents)")
    .eq("id", id).maybeSingle();
  if (!a) notFound();
  const [{ data: docs }, { data: screenings }, { data: products }] = await Promise.all([
    supabase.from("application_documents").select("id, name, storage_path, size_bytes, created_at").eq("application_id", id).order("created_at"),
    supabase.from("screening_requests").select("id, status, charge_status, price_cents, product_key, credit_score, recommendation, summary, provider, requested_at, applicant_invited_at")
      .eq("application_id", id).order("requested_at", { ascending: false }),
    supabase.from("screening_products").select("key, name, description, price_cents").eq("active", true).order("sort_order"),
  ]);
  const signed = docs?.length
    ? (await supabase.storage.from("applications").createSignedUrls(docs.map((d) => d.storage_path), 600)).data ?? []
    : [];
  const d = (a.details ?? {}) as ApplicationDetails;
  const p = a.properties as unknown as { name: string; address_line1: string; city: string; state: string };
  const u = a.units as unknown as { label: string; market_rent_cents: number | null } | null;
  const rent = (a.application_links as unknown as { rent_cents: number | null } | null)?.rent_cents ?? u?.market_rent_cents ?? null;
  const ratio = rent && a.monthly_income_cents ? (Number(a.monthly_income_cents) / Number(rent)).toFixed(1) : null;
  const open = ["submitted", "info_requested"].includes(a.status);
  const active = (screenings ?? []).filter((s) => s.status !== "canceled");
  const done = active.find((s) => ["paid", "sandbox"].includes(s.charge_status));
  const unpaid = active.find((s) => ["unpaid", "pending", "failed"].includes(s.charge_status));
  const notice = needsAdverseNotice(a);

  return (
    <>
      <PageHeader
        title={`${a.first_name} ${a.last_name}`}
        description={`Applied ${shortDate(a.submitted_at, workspace.time_zone)} for ${p.name}${u ? ` · ${u.label}` : ""}`}
        action={<Badge tone={a.status === "approved" ? "green" : a.status === "denied" ? "red" : a.status === "info_requested" ? "amber" : "zinc"}>{STATUS_LABEL[a.status]}</Badge>}
      />
      {screening === "paid" && <p className="mb-4 rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-800">Payment received. TransUnion will email the applicant to verify their identity; the report appears here when they finish.</p>}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Applicant">
            <dl className="grid gap-3 sm:grid-cols-3">
              <Detail label="Email"><a className="hover:underline" href={`mailto:${a.email}`}>{a.email}</a></Detail>
              <Detail label="Phone">{a.phone}</Detail>
              <Detail label="Date of birth">{a.date_of_birth ? shortDate(a.date_of_birth) : null}</Detail>
              <Detail label="SSN">{a.ssn_last4 ? `•••-••-${a.ssn_last4}` : null}</Detail>
              <Detail label="Desired move-in">{a.desired_move_in ? shortDate(a.desired_move_in) : null}</Detail>
              <Detail label="Monthly income">{a.monthly_income_cents != null ? <>{money(a.monthly_income_cents)}{ratio && <span className="text-zinc-500"> · {ratio}× rent</span>}</> : null}</Detail>
              <Detail label="Current address">{a.current_address}</Detail>
            </dl>
          </Card>
          <Card title="Residence, work and references">
            <div className="space-y-5">
              <Sub title="Current residence"><Block row={d.current_residence} labels={{ landlord_name: "Landlord", landlord_phone: "Landlord phone", moved_in: "Moved in", rent: "Rent", reason_leaving: "Reason for moving" }} /></Sub>
              {d.previous_residence && <Sub title="Previous residence"><Block row={d.previous_residence} labels={{ address: "Address", landlord_name: "Landlord", landlord_phone: "Landlord phone", from: "From", to: "To" }} /></Sub>}
              <Sub title="Employment"><Block row={d.employment} labels={{ employer: "Employer", job_title: "Job title", supervisor_name: "Supervisor", supervisor_phone: "Supervisor phone", start_date: "Start date" }} /></Sub>
              {d.other_income && <Sub title="Other income"><Block row={d.other_income} labels={{ source: "Source", monthly_amount: "Monthly" }} /></Sub>}
              <Sub title="References"><Rows rows={d.references} fields={[["name", "Name"], ["relationship", "Relationship"], ["phone", "Phone"]]} /></Sub>
            </div>
          </Card>
          <Card title="Household">
            <div className="space-y-5">
              <Sub title="Other occupants"><Rows rows={d.occupants} fields={[["name", "Name"], ["relationship", "Relationship"], ["age", "Age"]]} /></Sub>
              <Sub title="Pets"><Rows rows={d.pets} fields={[["kind", "Type"], ["name", "Name"], ["breed", "Breed"], ["weight_lbs", "Lbs"], ["assistance_animal", "Assistance"]]} /></Sub>
              <Sub title="Vehicles"><Rows rows={d.vehicles} fields={[["make", "Make"], ["model", "Model"], ["year", "Year"], ["color", "Color"], ["plate", "Plate"], ["plate_state", "State"]]} /></Sub>
              {d.notes && <Sub title="Notes from the applicant"><p className="whitespace-pre-wrap text-sm">{d.notes}</p></Sub>}
            </div>
          </Card>
          <Card title="Documents">
            {!docs?.length ? <p className="text-sm text-zinc-500">No documents uploaded yet.</p> : (
              <ul className="space-y-1 text-sm">
                {docs.map((doc, i) => (
                  <li key={doc.id}>
                    {signed[i]?.signedUrl ? <a className="text-brand-700 hover:underline" href={signed[i].signedUrl} target="_blank">{doc.name}</a> : doc.name}
                    <span className="text-xs text-zinc-500"> · {shortDate(doc.created_at, workspace.time_zone)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Consent">
            <p className="text-sm">Signed &ldquo;{a.consent_name}&rdquo; on {dateTime(a.consent_at, workspace.time_zone)}
              {a.consent_ip ? ` from ${a.consent_ip}` : ""}. Authorization version {a.consent_version}.</p>
          </Card>
        </div>

        <div className="space-y-6">
          {FEATURES.screening && (
            <Card title="Screening">
              {active.map((s) => (
                <div key={s.id} className="mb-4 space-y-1 text-sm">
                  <p className="font-medium">{(products ?? []).find((x) => x.key === s.product_key)?.name ?? "Screening"} · {s.price_cents != null ? money(s.price_cents) : ""}</p>
                  <p className="text-xs text-zinc-500">{SCREENING_STATUS_LABEL[s.status] ?? s.status} · {CHARGE_LABEL[s.charge_status] ?? s.charge_status} · {shortDate(s.requested_at, workspace.time_zone)}</p>
                  {s.credit_score && <p>Credit score <span className="font-semibold">{s.credit_score}</span> · <Badge tone={s.recommendation === "accept" ? "green" : s.recommendation === "decline" ? "red" : "amber"}>{s.recommendation}</Badge></p>}
                  {s.summary && <p className="text-xs text-zinc-600 dark:text-zinc-400">{s.summary}</p>}
                  {["unpaid", "pending", "failed"].includes(s.charge_status) && (
                    <ActionForm action={cancelScreening} submitLabel="Cancel order" className="pt-1">
                      <input type="hidden" name="screening_id" value={s.id} />
                    </ActionForm>
                  )}
                </div>
              ))}
              {open && !done && (
                <ActionForm action={orderScreening} submitLabel={unpaid ? "Pay and run screening" : "Run screening"}>
                  <input type="hidden" name="id" value={a.id} />
                  <Field label="Package">
                    <Select name="product" defaultValue={unpaid?.product_key ?? "plus"}>
                      {(products ?? []).map((x) => <option key={x.key} value={x.key}>{x.name} · {money(x.price_cents)}</option>)}
                    </Select>
                  </Field>
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" name="permissible_purpose" className="mt-1" />
                    I&apos;m ordering this report only to evaluate this rental application, and I&apos;ll use the same screening for every applicant I consider.
                  </label>
                  <p className="text-xs text-zinc-500">Charged to you per screening. TransUnion emails the applicant to verify identity and consent; the report appears here when they finish. Test mode: no charge, sample data.</p>
                </ActionForm>
              )}
              {!open && !active.length && <p className="text-sm text-zinc-500">No screening was run.</p>}
            </Card>
          )}

          {open && (
            <Card title="Decision">
              <div className="space-y-5">
                <ActionForm action={approveApplication} submitLabel="Approve">
                  <input type="hidden" name="id" value={a.id} />
                  <Field label="Conditions (optional)" hint="e.g. a higher deposit or a cosigner. If based on the report, a notice is required."><Input name="conditions" maxLength={1000} /></Field>
                  {done?.credit_score && <Field label="Credit score key factors" hint="Copy from the report. Needed for the notice if you add conditions."><Input name="score_key_factors" maxLength={1000} /></Field>}
                </ActionForm>
                <details>
                  <summary className="cursor-pointer text-sm font-medium text-alert">Deny</summary>
                  <ActionForm action={denyApplication} submitLabel="Deny application" className="mt-3 space-y-3">
                    <input type="hidden" name="id" value={a.id} />
                    <fieldset className="space-y-1 text-sm">
                      <legend className="mb-1 text-xs text-zinc-500">Reasons (apply the same criteria to every applicant)</legend>
                      {Object.entries(DENIAL_REASONS).map(([k, l]) => (
                        <label key={k} className="flex items-start gap-2"><input type="checkbox" name="reasons" value={k} className="mt-1" /> {l}</label>
                      ))}
                    </fieldset>
                    {done?.credit_score && <Field label="Credit score key factors" hint="Copy from the report for the notice."><Input name="score_key_factors" maxLength={1000} /></Field>}
                    <Field label="Private note (not sent)"><Textarea name="note" rows={2} maxLength={2000} /></Field>
                  </ActionForm>
                </details>
                <details>
                  <summary className="cursor-pointer text-sm font-medium text-brand-700">Request more information</summary>
                  <ActionForm action={requestApplicationInfo} submitLabel="Send request" className="mt-3 space-y-3">
                    <input type="hidden" name="id" value={a.id} />
                    <Textarea name="message" rows={3} required maxLength={2000} placeholder="Please upload your two most recent pay stubs." />
                  </ActionForm>
                </details>
                {a.info_request && <p className="text-xs text-zinc-500">Last request ({shortDate(a.info_requested_at, workspace.time_zone)}): {a.info_request}</p>}
              </div>
            </Card>
          )}

          {(a.status === "denied" || notice) && (
            <Card title={notice ? "Adverse action notice (required)" : "Denial letter"}>
              <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
                {notice
                  ? "Your decision relied on a screening report, so federal law requires this notice. Send it promptly."
                  : "No screening report was used. A short letter with your reasons is still good practice."}
              </p>
              {a.adverse_notice_sent_at
                ? <p className="text-sm">Sent {shortDate(a.adverse_notice_sent_at, workspace.time_zone)}.</p>
                : (
                  <div className="space-y-3">
                    <ButtonLink href={`/app/applications/${a.id}/notice`} variant="secondary">View and print</ButtonLink>
                    <ActionForm action={sendAdverseNotice} submitLabel="Email it to the applicant"><input type="hidden" name="id" value={a.id} /></ActionForm>
                    <ActionForm action={markNoticeDelivered} submitLabel="I delivered it another way"><input type="hidden" name="id" value={a.id} /></ActionForm>
                  </div>
                )}
            </Card>
          )}

          {a.status === "approved" && (
            <Card title="Next step">
              {a.lease_id
                ? <p className="text-sm">Lease created. <Link className="text-brand-700 hover:underline" href={`/app/leases/${a.lease_id}`}>Open the lease</Link></p>
                : (
                  <ActionForm action={convertApplication} submitLabel={a.tenant_id ? "Continue to lease" : "Create tenant and lease"}>
                    <input type="hidden" name="id" value={a.id} />
                    <p className="text-sm text-zinc-600 dark:text-zinc-400">Adds {a.first_name} as a tenant with their pets and vehicles, then opens a new lease for {u ? `unit ${u.label}` : "the unit"}.</p>
                  </ActionForm>
                )}
              {a.tenant_id && <p className="mt-2 text-xs"><Link className="text-brand-700 hover:underline" href={`/app/tenants/${a.tenant_id}`}>Tenant record</Link></p>}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
