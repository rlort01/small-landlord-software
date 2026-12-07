import { io } from "next/cache";
import { FEATURES } from "@/lib/features";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card, Field, Input, PageHeader, Select } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { createLease } from "@/lib/actions/leases";
import { todayIso } from "@/lib/format";

export default function NewLeasePage({ searchParams }: PageProps<"/app/leases/new">) {
  return (
    <>
      <PageHeader
        title="New lease"
        description="Saving the lease bills the deposit and every rent charge due so far, so the tenant ledger is correct from day one."
      />
      <Card className="max-w-2xl">
        <ActionForm action={createLease} submitLabel="Create lease">
          <Suspense fallback={<p className="text-sm text-zinc-500">Loading units and tenants…</p>}>
            <Pickers searchParams={searchParams} />
          </Suspense>

          <fieldset className="space-y-3 rounded-md border border-dashed border-zinc-300 p-4 dark:border-zinc-700">
            <legend className="px-1 text-sm text-zinc-500">…or add a new tenant</legend>
            <div className="grid grid-cols-2 gap-3">
              <Field label="First name"><Input name="first_name" maxLength={80} /></Field>
              <Field label="Last name"><Input name="last_name" maxLength={80} /></Field>
              <Field label="Email"><Input name="email" type="email" maxLength={200} /></Field>
              <Field label="Phone"><Input name="phone" type="tel" maxLength={30} /></Field>
            </div>
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2">
            <Suspense><StartDate searchParams={searchParams} /></Suspense>
            <Field label="End date" hint="Leave blank for month to month."><Input name="end_date" type="date" /></Field>
            <Field label="Monthly rent"><Input name="rent" required inputMode="decimal" placeholder="1,500" /></Field>
            <Field label="Rent due day" hint="1 to 28"><Input name="rent_due_day" type="number" min={1} max={28} defaultValue={1} /></Field>
            <Field label="Security deposit"><Input name="deposit" inputMode="decimal" placeholder="0" /></Field>
            <Field label="Late fee (flat)" hint="Check your state's limits."><Input name="late_fee" inputMode="decimal" placeholder="0" /></Field>
            <Field label="Grace period (days)"><Input name="late_fee_grace_days" type="number" min={0} max={31} defaultValue={5} /></Field>
          </div>
          <Field label="Where the deposit is held" hint="Bank and account type. Several states require a separate or interest-bearing account.">
            <Input name="deposit_held_at" maxLength={200} placeholder="e.g. Chase savings ••1234 (separate deposit account)" />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="prorate_first_month" defaultChecked /> Prorate a partial first month
          </label>
          <div className="rounded-md bg-brand-50 p-3 text-sm dark:bg-zinc-900">
            <p className="text-zinc-600 dark:text-zinc-400">
              We check the deposit and late fee against the property&apos;s state rules{FEATURES.stateRules && <> (<a className="text-brand-700 hover:underline" href="/app/compliance" target="_blank">see the rules</a>)</>}.
              This is general information, not legal advice.
            </p>
            <label className="mt-2 flex items-center gap-2">
              <input type="checkbox" name="acknowledge_rules" /> I&apos;ve reviewed the state rules and want to save these terms anyway
            </label>
          </div>
        </ActionForm>
      </Card>
    </>
  );
}

async function StartDate({ searchParams }: { searchParams: PageProps<"/app/leases/new">["searchParams"] }) {
  await io(); // reads the clock, so render per request
  const { start } = await searchParams;
  const value = typeof start === "string" && /^\d{4}-\d{2}-\d{2}$/.test(start) && start > todayIso() ? start : todayIso();
  return <Field label="Start date"><Input name="start_date" type="date" required defaultValue={value} /></Field>;
}

async function Pickers({ searchParams }: { searchParams: PageProps<"/app/leases/new">["searchParams"] }) {
  const { unit, tenant, application } = await searchParams;
  const { supabase } = await requireWorkspace();
  const [{ data: units }, { data: tenants }] = await Promise.all([
    supabase.from("rent_roll").select("unit_id, unit_label, property_name, is_vacant").eq("is_vacant", true).order("property_name"),
    supabase.from("tenants").select("id, first_name, last_name").order("last_name"),
  ]);
  return (
    <>
      <Field label="Unit" hint={units?.length ? undefined : "No vacant units. Add a unit or end a lease first."}>
        <Select name="unit_id" required defaultValue={typeof unit === "string" ? unit : undefined}>
          {(units ?? []).map((u) => (
            <option key={u.unit_id} value={u.unit_id}>{u.property_name} · {u.unit_label}</option>
          ))}
        </Select>
      </Field>
      {typeof application === "string" && /^[0-9a-f-]{36}$/.test(application) && <input type="hidden" name="application_id" value={application} />}
      <Field label="Tenant">
        <Select name="tenant_id" defaultValue={typeof tenant === "string" ? tenant : ""}>
          <option value="">New tenant (enter below)</option>
          {(tenants ?? []).map((t) => <option key={t.id} value={t.id}>{t.first_name} {t.last_name}</option>)}
        </Select>
      </Field>
    </>
  );
}
