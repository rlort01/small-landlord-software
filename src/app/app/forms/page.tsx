import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { OwnerDocsAckCard, OwnerDocsReminder } from "@/components/owner-docs-ack";
import { Card, Field, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { createLeaseDocument } from "@/lib/actions/esign";
import { requireWorkspace } from "@/lib/auth";
import { categoryLabel, customFields, fieldLabel, TEMPLATE_CATEGORIES } from "@/lib/leases/template";
import { hasOwnerDocsAck } from "@/lib/owner-docs-ack";

export default function DocumentsPage() {
  return (
    <>
      <PageHeader title="Create a document" description="Pick one of your templates and a lease. Lease details fill in, and the draft opens for you to edit, print, or send to the tenant to sign." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Library /></Suspense>
    </>
  );
}

async function Library() {
  const { supabase, user } = await requireWorkspace();
  if (!(await hasOwnerDocsAck(supabase, user.id))) return <OwnerDocsAckCard />;
  const [{ data: templates }, { data: leases }] = await Promise.all([
    supabase.from("lease_templates").select("id, name, category, state, description, body").is("archived_at", null).order("name"),
    supabase.from("leases")
      .select("id, status, start_date, units(label, properties(name)), lease_tenants(tenants(first_name, last_name))")
      .in("status", ["active", "ended"]).order("start_date", { ascending: false }).limit(200),
  ]);
  const options = (leases ?? []).map((l) => {
    const u = l.units as unknown as { label: string; properties: { name: string } };
    const names = (l.lease_tenants as unknown as { tenants: { first_name: string; last_name: string } }[]).map((t) => `${t.tenants.first_name} ${t.tenants.last_name}`).join(", ");
    return { id: l.id, label: `${u.properties.name} · ${u.label}${names ? ` · ${names}` : ""}${l.status === "ended" ? " (ended)" : ""}` };
  });
  if (!templates?.length) {
    return (
      <>
        <OwnerDocsReminder />
        <Card><p className="text-sm text-zinc-600">You haven&apos;t written any templates yet. <Link className="font-medium text-brand-700 hover:underline" href="/app/templates">Write one (or have Skip draft it)</Link>.</p></Card>
      </>
    );
  }
  if (!options.length) return <Card><p className="text-sm text-zinc-500">Documents fill in from a lease. Add a lease first.</p></Card>;
  const categories = TEMPLATE_CATEGORIES.map(([k]) => k as string).filter((k) => templates.some((t) => t.category === k));
  return (
    <div className="space-y-8">
      <OwnerDocsReminder />
      {categories.map((c) => (
        <section key={c}>
          <h2 className="mb-3 text-base font-semibold">{categoryLabel(c)}</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {templates.filter((t) => t.category === c).map((t) => (
              <Card key={t.id} title={t.name}>
                <p className="mb-3 text-sm text-zinc-600">
                  {[t.state ?? "Any state", t.description].filter(Boolean).join(" · ")}{" "}
                  <Link className="text-brand-700 hover:underline" href={`/app/templates?id=${t.id}`}>Edit template</Link>
                </p>
                <details>
                  <summary className="cursor-pointer text-sm font-medium text-brand-700">Fill it in</summary>
                  <ActionForm action={createLeaseDocument} submitLabel="Create draft" className="mt-3 space-y-3">
                    <input type="hidden" name="template_id" value={t.id} />
                    <Field label="Lease"><Select name="lease_id" required>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</Select></Field>
                    {customFields(t.body).map((name) => (
                      <Field key={name} label={fieldLabel(name)}>
                        {/(reason|details|description|notes|items|list)/.test(name)
                          ? <Textarea name={`f_${name}`} rows={3} maxLength={4000} />
                          : <Input name={`f_${name}`} maxLength={4000} />}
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
