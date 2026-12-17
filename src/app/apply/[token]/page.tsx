import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { Captcha } from "@/components/captcha";
import { SkipLogo } from "@/components/brand";
import { Card, Field, Input, Select, Textarea } from "@/components/ui";
import { submitApplication } from "@/lib/actions/applications";
import { FAIR_HOUSING_NOTE, ROWS, consentText } from "@/lib/applications";
import { createClient } from "@/lib/supabase/server";
import { money } from "@/lib/format";
import { PRODUCT_NAME } from "@/lib/config";

export const metadata = { title: "Rental application", robots: { index: false } };

export default function ApplyPage({ params }: PageProps<"/apply/[token]">) {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6">
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <Application params={params} />
      </Suspense>
      <p className="mt-10 flex items-center justify-center gap-2 text-xs text-zinc-500">Powered by <SkipLogo size={14} /></p>
    </main>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3 border-t border-line pt-5">
      <legend className="font-display text-base font-bold text-brand-900 dark:text-white">{title}</legend>
      {hint && <p className="text-sm text-zinc-500">{hint}</p>}
      {children}
    </fieldset>
  );
}

const grid = "grid gap-3 sm:grid-cols-2";

async function Application({ params }: { params: PageProps<"/apply/[token]">["params"] }) {
  const { token } = await params;
  if (!/^[0-9a-f]{64}$/.test(token)) notFound();
  const supabase = await createClient();
  const { data } = await supabase.rpc("application_link_info", { p_token: token });
  const info = (data as { property_name: string; unit_label: string | null; city: string; state: string; rent_cents: number | null;
    bedrooms: number | null; bathrooms: number | null; owner_name: string; title: string | null; is_open: boolean }[] | null)?.[0];
  if (!info) notFound();

  const heading = info.title ?? `${info.property_name}${info.unit_label ? ` · ${info.unit_label}` : ""}`;
  if (!info.is_open) {
    return <Card title={heading}><p className="text-sm">This listing is no longer taking applications. Contact {info.owner_name} with any questions.</p></Card>;
  }

  return (
    <>
      <header className="mb-6">
        <p className="text-sm text-zinc-500">Rental application for</p>
        <h1 className="font-display text-2xl font-extrabold text-brand-900 dark:text-white">{heading}</h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          {info.city}, {info.state}
          {info.rent_cents ? ` · ${money(info.rent_cents)}/month` : ""}
          {info.bedrooms != null ? ` · ${info.bedrooms} bd` : ""}{info.bathrooms != null ? ` / ${info.bathrooms} ba` : ""}
          {` · Owner: ${info.owner_name}`}
        </p>
        <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">
          There is no fee to apply. The owner makes every decision. You can upload pay stubs and ID after you submit.
        </p>
      </header>

      <Card>
        <ActionForm action={submitApplication} submitLabel="Submit application" className="space-y-6">
          <input type="hidden" name="token" value={token} />
          {/* Honeypot: hidden from people, filled in by bots. */}
          <div aria-hidden className="hidden"><label>Company website<input name="company_website" tabIndex={-1} autoComplete="off" /></label></div>

          <Section title="About you">
            <div className={grid}>
              <Field label="First name"><Input name="first_name" required maxLength={80} autoComplete="given-name" /></Field>
              <Field label="Last name"><Input name="last_name" required maxLength={80} autoComplete="family-name" /></Field>
              <Field label="Email"><Input name="email" type="email" required maxLength={200} autoComplete="email" /></Field>
              <Field label="Phone"><Input name="phone" type="tel" maxLength={30} autoComplete="tel" /></Field>
              <Field label="Date of birth"><Input name="date_of_birth" type="date" /></Field>
              <Field label="Last 4 of SSN or ITIN" hint="Only the last 4. The screening company collects the full number itself.">
                <Input name="ssn_last4" inputMode="numeric" maxLength={4} pattern="[0-9]{4}" autoComplete="off" />
              </Field>
              <Field label="Desired move-in date"><Input name="desired_move_in" type="date" /></Field>
            </div>
          </Section>

          <Section title="Where you live now">
            <Field label="Current address"><Input name="current_address" maxLength={300} autoComplete="street-address" /></Field>
            <div className={grid}>
              <Field label="Landlord or manager name"><Input name="cur_landlord_name" maxLength={120} /></Field>
              <Field label="Landlord phone"><Input name="cur_landlord_phone" type="tel" maxLength={30} /></Field>
              <Field label="Moved in"><Input name="cur_moved_in" type="month" /></Field>
              <Field label="Monthly rent"><Input name="cur_rent" inputMode="decimal" maxLength={12} /></Field>
            </div>
            <Field label="Reason for moving"><Input name="cur_reason_leaving" maxLength={120} /></Field>
            <details className="text-sm">
              <summary className="cursor-pointer font-medium text-brand-700">Previous address (if less than 2 years at current)</summary>
              <div className="mt-3 space-y-3">
                <Field label="Previous address"><Input name="prev_address" maxLength={300} /></Field>
                <div className={grid}>
                  <Field label="Landlord name"><Input name="prev_landlord_name" maxLength={120} /></Field>
                  <Field label="Landlord phone"><Input name="prev_landlord_phone" type="tel" maxLength={30} /></Field>
                  <Field label="From"><Input name="prev_from" type="month" /></Field>
                  <Field label="To"><Input name="prev_to" type="month" /></Field>
                </div>
              </div>
            </details>
          </Section>

          <Section title="Work and income">
            <div className={grid}>
              <Field label="Employer"><Input name="emp_employer" maxLength={120} /></Field>
              <Field label="Job title"><Input name="emp_job_title" maxLength={120} /></Field>
              <Field label="Supervisor name"><Input name="emp_supervisor_name" maxLength={120} /></Field>
              <Field label="Supervisor phone"><Input name="emp_supervisor_phone" type="tel" maxLength={30} /></Field>
              <Field label="Start date"><Input name="emp_start_date" type="date" /></Field>
              <Field label="Total monthly income (before tax)"><Input name="monthly_income" inputMode="decimal" maxLength={12} placeholder="5,000" /></Field>
              <Field label="Other income source" hint="Optional. Include only what you want considered."><Input name="oth_source" maxLength={120} /></Field>
              <Field label="Other monthly income"><Input name="oth_monthly_amount" inputMode="decimal" maxLength={12} /></Field>
            </div>
          </Section>

          <Section title="References">
            {Array.from({ length: ROWS.references }, (_, i) => (
              <div key={i} className="grid gap-3 sm:grid-cols-3">
                <Field label={`Reference ${i + 1} name`}><Input name={`references_${i}_name`} maxLength={120} /></Field>
                <Field label="Relationship"><Input name={`references_${i}_relationship`} maxLength={120} /></Field>
                <Field label="Phone"><Input name={`references_${i}_phone`} type="tel" maxLength={30} /></Field>
              </div>
            ))}
          </Section>

          <Section title="Who will live with you" hint="Everyone else who will live in the home, including children.">
            {Array.from({ length: ROWS.occupants }, (_, i) => (
              <div key={i} className="grid gap-3 sm:grid-cols-3">
                <Field label={`Occupant ${i + 1} name`}><Input name={`occupants_${i}_name`} maxLength={120} /></Field>
                <Field label="Relationship"><Input name={`occupants_${i}_relationship`} maxLength={120} /></Field>
                <Field label="Age"><Input name={`occupants_${i}_age`} inputMode="numeric" maxLength={3} /></Field>
              </div>
            ))}
          </Section>

          <Section title="Pets" hint="Assistance animals are not pets, and pet rules and fees don't apply to them. You can tell us about one here or separately.">
            {Array.from({ length: ROWS.pets }, (_, i) => (
              <div key={i} className="grid gap-3 sm:grid-cols-5">
                <Field label="Type">
                  <Select name={`pets_${i}_kind`} defaultValue="">
                    <option value="">—</option>
                    {["dog", "cat", "bird", "fish", "reptile", "other"].map((k) => <option key={k} value={k}>{k}</option>)}
                  </Select>
                </Field>
                <Field label="Name"><Input name={`pets_${i}_name`} maxLength={120} /></Field>
                <Field label="Breed"><Input name={`pets_${i}_breed`} maxLength={120} /></Field>
                <Field label="Weight (lbs)"><Input name={`pets_${i}_weight_lbs`} inputMode="decimal" maxLength={6} /></Field>
                <Field label="Assistance animal">
                  <Select name={`pets_${i}_assistance_animal`} defaultValue=""><option value="">No</option><option value="yes">Yes</option></Select>
                </Field>
              </div>
            ))}
          </Section>

          <Section title="Vehicles">
            {Array.from({ length: ROWS.vehicles }, (_, i) => (
              <div key={i} className="grid gap-3 sm:grid-cols-6">
                <Field label="Make"><Input name={`vehicles_${i}_make`} maxLength={60} /></Field>
                <Field label="Model"><Input name={`vehicles_${i}_model`} maxLength={60} /></Field>
                <Field label="Year"><Input name={`vehicles_${i}_year`} inputMode="numeric" maxLength={4} /></Field>
                <Field label="Color"><Input name={`vehicles_${i}_color`} maxLength={30} /></Field>
                <Field label="Plate"><Input name={`vehicles_${i}_plate`} maxLength={12} /></Field>
                <Field label="State"><Input name={`vehicles_${i}_plate_state`} maxLength={2} /></Field>
              </div>
            ))}
          </Section>

          <Section title="Anything else">
            <Textarea name="notes" maxLength={2000} placeholder="Optional" />
          </Section>

          <Section title="Authorization and signature">
            <div className="space-y-2 rounded-md bg-brand-50 p-4 text-sm text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
              {consentText(info.owner_name).map((p) => <p key={p.slice(0, 24)}>{p}</p>)}
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="consent" required className="mt-1" />
              I have read and agree to the authorization above.
            </label>
            <Field label="Signature" hint="Type your full name."><Input name="signature" required maxLength={160} autoComplete="name" /></Field>
            <p className="text-xs text-zinc-500">{FAIR_HOUSING_NOTE} {PRODUCT_NAME} provides this form as software for the owner; the owner reviews applications and makes all decisions.</p>
          </Section>
          <Captcha />
        </ActionForm>
      </Card>
    </>
  );
}
