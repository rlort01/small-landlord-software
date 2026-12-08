import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card, Field, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { createFormDocument } from "@/lib/actions/forms-library";
import { requireWorkspace } from "@/lib/auth";
import { FORMS } from "@/lib/leases/forms-library";

export default function FormsPage() {
  return (
    <>
      <PageHeader title="Forms & notices" description="Common landlord letters, filled in from the lease. Each one opens as a draft you can edit, print, or send to the tenant to sign." />
      <p className="mb-6 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">These are general templates, not legal advice. Notice periods and required wording vary by state and city, so check your local rules before serving a notice.</p>
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Library /></Suspense>
    </>
  );
}

async function Library() {
  const { supabase } = await requireWorkspace();
  const { data: leases } = await supabase.from("leases")
    .select("id, status, start_date, units(label, properties(name)), lease_tenants(tenants(first_name, last_name))")
    .in("status", ["active", "ended"]).order("start_date", { ascending: false }).limit(200);
  const options = (leases ?? []).map((l) => {
    const u = l.units as unknown as { label: string; properties: { name: string } };
    const names = (l.lease_tenants as unknown as { tenants: { first_name: string; last_name: string } }[]).map((t) => `${t.tenants.first_name} ${t.tenants.last_name}`).join(", ");
    return { id: l.id, label: `${u.properties.name} · ${u.label}${names ? ` · ${names}` : ""}${l.status === "ended" ? " (ended)" : ""}` };
  });
  if (!options.length) return <Card><p className="text-sm text-zinc-500">Forms fill in from a lease. Add a lease first.</p></Card>;
  const categories = [...new Set(FORMS.map((f) => f.category))];
  return (
    <div className="space-y-8">
      {categories.map((c) => (
        <section key={c}>
          <h2 className="mb-3 text-base font-semibold">{c}</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {FORMS.filter((f) => f.category === c).map((f) => (
              <Card key={f.key} title={f.title}>
                <p className="mb-3 text-sm text-zinc-600">{f.summary}{f.signable ? " The tenant can sign it in the portal." : ""}</p>
                <details>
                  <summary className="cursor-pointer text-sm font-medium text-brand-700">Fill it in</summary>
                  <ActionForm action={createFormDocument} submitLabel="Create draft" className="mt-3 space-y-3">
                    <input type="hidden" name="form_key" value={f.key} />
                    <Field label="Lease"><Select name="lease_id" required>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</Select></Field>
                    {f.fields.map((x) => (
                      <Field key={x.name} label={x.label} hint={x.hint}>
                        {x.type === "textarea" ? <Textarea name={x.name} rows={3} maxLength={4000} />
                          : <Input name={x.name} type={x.type === "date" ? "date" : "text"} inputMode={x.type === "money" ? "decimal" : undefined} maxLength={300} />}
                      </Field>
                    ))}
                  </ActionForm>
                </details>
              </Card>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
