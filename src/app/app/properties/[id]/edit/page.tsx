import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card, Field, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { updatePropertyDetails } from "@/lib/actions/records";
import { requireWorkspace } from "@/lib/auth";

export default function EditPropertyPage({ params }: PageProps<"/app/properties/[id]/edit">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Edit params={params} />
    </Suspense>
  );
}

const cents = (v: unknown) => (v == null ? "" : (Number(v) / 100).toFixed(2));

async function Edit({ params }: { params: PageProps<"/app/properties/[id]/edit">["params"] }) {
  const { id } = await params;
  const { supabase } = await requireWorkspace();
  const { data: p } = await supabase.from("properties").select("*").eq("id", id).maybeSingle();
  if (!p) notFound();
  const s = (k: string) => (p[k] == null ? "" : String(p[k]));
  return (
    <>
      <PageHeader title={`Edit ${p.name}`} description="Everything here is private to your account. Tenants never see it." />
      <Card className="max-w-3xl">
        <ActionForm action={updatePropertyDetails} submitLabel="Save details" className="space-y-6">
          <input type="hidden" name="id" value={p.id} />
          <section className="grid gap-3 sm:grid-cols-2">
            <Field label="Name"><Input name="name" required maxLength={100} defaultValue={s("name")} /></Field>
            <Field label="Type">
              <Select name="property_type" defaultValue={s("property_type")}>
                {[["single_family", "Single family"], ["multi_family", "Multi-family"], ["condo", "Condo"], ["townhouse", "Townhouse"], ["mobile_home", "Mobile home"], ["other", "Other"]]
                  .map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </Field>
            <Field label="Address"><Input name="address_line1" required maxLength={200} defaultValue={s("address_line1")} /></Field>
            <Field label="Address line 2"><Input name="address_line2" maxLength={200} defaultValue={s("address_line2")} /></Field>
            <Field label="City"><Input name="city" required maxLength={100} defaultValue={s("city")} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="State" hint="Sets which state rules apply."><Input name="state" required maxLength={2} defaultValue={s("state")} /></Field>
              <Field label="ZIP"><Input name="postal_code" required maxLength={10} defaultValue={s("postal_code")} /></Field>
            </div>
            <Field label="Year built" hint="Before 1978 needs a lead-paint disclosure."><Input name="year_built" type="number" min={1700} max={2100} defaultValue={s("year_built")} /></Field>
            <Field label="Square feet"><Input name="square_feet" type="number" min={1} defaultValue={s("square_feet")} /></Field>
            <Field label="Parcel number (APN)"><Input name="parcel_number" maxLength={60} defaultValue={s("parcel_number")} /></Field>
            <Field label="Purchase date"><Input name="purchase_date" type="date" defaultValue={s("purchase_date")} /></Field>
            <Field label="Purchase price"><Input name="purchase_price" inputMode="decimal" defaultValue={cents(p.purchase_price_cents)} /></Field>
            <Field label="City or county rules" hint="e.g. rent control, registration, inspections"><Input name="city_rules_note" maxLength={1000} defaultValue={s("city_rules_note")} /></Field>
          </section>
          <section>
            <h3 className="mb-2 text-sm font-semibold">Mortgage</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Lender"><Input name="mortgage_lender" maxLength={120} defaultValue={s("mortgage_lender")} /></Field>
              <Field label="Monthly payment"><Input name="mortgage_payment" inputMode="decimal" defaultValue={cents(p.mortgage_payment_cents)} /></Field>
              <Field label="Current balance"><Input name="mortgage_balance" inputMode="decimal" defaultValue={cents(p.mortgage_balance_cents)} /></Field>
              <Field label="Interest rate (%)"><Input name="mortgage_rate" inputMode="decimal" defaultValue={p.mortgage_rate_bp == null ? "" : (p.mortgage_rate_bp / 100).toString()} /></Field>
              <Field label="Maturity date"><Input name="mortgage_maturity_date" type="date" defaultValue={s("mortgage_maturity_date")} /></Field>
            </div>
          </section>
          <section>
            <h3 className="mb-2 text-sm font-semibold">Insurance</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Carrier"><Input name="insurance_carrier" maxLength={120} defaultValue={s("insurance_carrier")} /></Field>
              <Field label="Policy number"><Input name="insurance_policy_number" maxLength={60} defaultValue={s("insurance_policy_number")} /></Field>
              <Field label="Annual premium"><Input name="insurance_premium" inputMode="decimal" defaultValue={cents(p.insurance_premium_cents)} /></Field>
              <Field label="Renewal date" hint="You'll get a reminder 30 days before."><Input name="insurance_renewal_date" type="date" defaultValue={s("insurance_renewal_date")} /></Field>
            </div>
          </section>
          <section>
            <h3 className="mb-2 text-sm font-semibold">Property tax and HOA</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Property tax (yearly)"><Input name="property_tax_annual" inputMode="decimal" defaultValue={cents(p.property_tax_annual_cents)} /></Field>
              <Field label="Next tax due date"><Input name="property_tax_due_date" type="date" defaultValue={s("property_tax_due_date")} /></Field>
              <Field label="HOA name"><Input name="hoa_name" maxLength={120} defaultValue={s("hoa_name")} /></Field>
              <Field label="HOA dues (monthly)"><Input name="hoa_dues" inputMode="decimal" defaultValue={cents(p.hoa_dues_cents)} /></Field>
              <Field label="HOA contact"><Input name="hoa_contact" maxLength={200} defaultValue={s("hoa_contact")} /></Field>
            </div>
          </section>
          <Field label="Notes"><Textarea name="notes" maxLength={4000} defaultValue={s("notes")} /></Field>
        </ActionForm>
      </Card>
    </>
  );
}
