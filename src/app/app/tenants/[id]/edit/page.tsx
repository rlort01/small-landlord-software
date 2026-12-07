import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card, Field, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { updateTenantDetails } from "@/lib/actions/records";
import { requireWorkspace } from "@/lib/auth";

export default function EditTenantPage({ params }: PageProps<"/app/tenants/[id]/edit">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Edit params={params} />
    </Suspense>
  );
}

async function Edit({ params }: { params: PageProps<"/app/tenants/[id]/edit">["params"] }) {
  const { id } = await params;
  const { supabase } = await requireWorkspace();
  const { data: t } = await supabase.from("tenants").select("*").eq("id", id).maybeSingle();
  if (!t) notFound();
  const s = (k: string) => (t[k] == null ? "" : String(t[k]));
  return (
    <>
      <PageHeader title={`Edit ${t.first_name} ${t.last_name}`} description="Only the last 4 characters of an ID number are kept. Never store full SSNs here." />
      <Card className="max-w-3xl">
        <ActionForm action={updateTenantDetails} submitLabel="Save tenant" className="space-y-6">
          <input type="hidden" name="id" value={t.id} />
          <section className="grid gap-3 sm:grid-cols-2">
            <Field label="First name"><Input name="first_name" required maxLength={80} defaultValue={s("first_name")} /></Field>
            <Field label="Last name"><Input name="last_name" required maxLength={80} defaultValue={s("last_name")} /></Field>
            <Field label="Email" hint="Used to link their portal account."><Input name="email" type="email" maxLength={200} defaultValue={s("email")} /></Field>
            <Field label="Phone"><Input name="phone" type="tel" maxLength={30} defaultValue={s("phone")} /></Field>
            <Field label="Alternate phone"><Input name="alt_phone" type="tel" maxLength={30} defaultValue={s("alt_phone")} /></Field>
            <Field label="Preferred contact">
              <Select name="preferred_contact" defaultValue={s("preferred_contact") || "email"}><option value="email">Email</option><option value="phone">Phone</option><option value="text">Text</option></Select>
            </Field>
            <Field label="Date of birth"><Input name="date_of_birth" type="date" defaultValue={s("date_of_birth")} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="ID type">
                <Select name="id_type" defaultValue={s("id_type")}>
                  <option value="">None</option><option value="ssn">SSN</option><option value="itin">ITIN</option>
                  <option value="drivers_license">Driver&apos;s license</option><option value="passport">Passport</option><option value="other">Other</option>
                </Select>
              </Field>
              <Field label="Last 4"><Input name="id_last4" maxLength={4} autoComplete="off" defaultValue={s("id_last4")} /></Field>
            </div>
          </section>
          <section>
            <h3 className="mb-2 text-sm font-semibold">Employment and income</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Employer"><Input name="employer" maxLength={120} defaultValue={s("employer")} /></Field>
              <Field label="Job title"><Input name="job_title" maxLength={120} defaultValue={s("job_title")} /></Field>
              <Field label="Employer phone"><Input name="employer_phone" maxLength={30} defaultValue={s("employer_phone")} /></Field>
              <Field label="Monthly income"><Input name="monthly_income" inputMode="decimal" defaultValue={t.monthly_income_cents == null ? "" : (Number(t.monthly_income_cents) / 100).toFixed(2)} /></Field>
              <Field label="Employed since"><Input name="employment_start" type="date" defaultValue={s("employment_start")} /></Field>
            </div>
          </section>
          <section>
            <h3 className="mb-2 text-sm font-semibold">Emergency contact</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Name"><Input name="emergency_name" maxLength={120} defaultValue={s("emergency_name")} /></Field>
              <Field label="Phone"><Input name="emergency_phone" maxLength={30} defaultValue={s("emergency_phone")} /></Field>
              <Field label="Relationship"><Input name="emergency_relationship" maxLength={60} defaultValue={s("emergency_relationship")} /></Field>
            </div>
          </section>
          <Field label="Forwarding address" hint="Where to send the deposit statement after move-out."><Input name="forwarding_address" maxLength={300} defaultValue={s("forwarding_address")} /></Field>
          <Field label="Notes"><Textarea name="notes" maxLength={4000} defaultValue={s("notes")} /></Field>
        </ActionForm>
      </Card>
    </>
  );
}
