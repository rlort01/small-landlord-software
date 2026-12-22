import type { SupabaseClient } from "@supabase/supabase-js";
import { ActionForm } from "@/components/action-form";
import { RemoveButton } from "@/components/archive-controls";
import { Badge, ButtonLink, Card, Detail, EmptyState, Field, Input, Select, Table, Td } from "@/components/ui";
import { addAccess, addAsset, addUtility, removeAccess, removeAsset, removeUtility } from "@/lib/actions/records";
import { money, shortDate, todayIso } from "@/lib/format";

export type PropertyRow = Record<string, string | number | null> & { id: string; state: string };

const pct = (bp: number | null) => (bp == null ? null : `${(bp / 100).toFixed(2)}%`);

export function PropertyDetailsCard({ p }: { p: PropertyRow }) {
  const v = (k: string) => p[k] as string | number | null;
  const m = (k: string) => (v(k) == null ? null : money(Number(v(k))));
  const d = (k: string) => (v(k) ? shortDate(String(v(k))) : null);
  return (
    <Card title="Property details">
      <div className="mb-4 flex justify-end"><ButtonLink variant="secondary" href={`/app/properties/${p.id}/edit`}>Edit details</ButtonLink></div>
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Detail label="Type">{String(v("property_type") ?? "").replace("_", " ")}</Detail>
        <Detail label="Year built">{v("year_built")}{Number(v("year_built")) && Number(v("year_built")) < 1978 ? <span className="ml-2"><Badge tone="amber">Pre-1978: lead disclosure</Badge></span> : null}</Detail>
        <Detail label="Square feet">{v("square_feet") ? Number(v("square_feet")).toLocaleString() : null}</Detail>
        <Detail label="Parcel / APN">{v("parcel_number")}</Detail>
        <Detail label="Purchased">{d("purchase_date")}</Detail>
        <Detail label="Purchase price">{m("purchase_price_cents")}</Detail>
        <Detail label="State rules">{p.state}</Detail>
        <Detail label="Local rules">{v("city_rules_note")}</Detail>
      </dl>
      <h3 className="mb-2 mt-6 text-sm font-semibold">Mortgage</h3>
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Detail label="Lender">{v("mortgage_lender")}</Detail>
        <Detail label="Monthly payment">{m("mortgage_payment_cents")}</Detail>
        <Detail label="Balance">{m("mortgage_balance_cents")}</Detail>
        <Detail label="Rate">{pct(v("mortgage_rate_bp") as number | null)}</Detail>
        <Detail label="Matures">{d("mortgage_maturity_date")}</Detail>
      </dl>
      <h3 className="mb-2 mt-6 text-sm font-semibold">Insurance, tax and HOA</h3>
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Detail label="Insurance carrier">{v("insurance_carrier")}</Detail>
        <Detail label="Policy number">{v("insurance_policy_number")}</Detail>
        <Detail label="Annual premium">{m("insurance_premium_cents")}</Detail>
        <Detail label="Renews">{d("insurance_renewal_date")}</Detail>
        <Detail label="Property tax (yearly)">{m("property_tax_annual_cents")}</Detail>
        <Detail label="Tax due">{d("property_tax_due_date")}</Detail>
        <Detail label="HOA">{v("hoa_name")}</Detail>
        <Detail label="HOA dues (monthly)">{m("hoa_dues_cents")}</Detail>
        <Detail label="HOA contact">{v("hoa_contact")}</Detail>
      </dl>
      {v("notes") && <p className="mt-6 whitespace-pre-wrap text-sm text-zinc-700 dark:text-zinc-300">{v("notes")}</p>}
    </Card>
  );
}

type UnitOpt = { id: string; label: string };
const unitSelect = (units: UnitOpt[]) => (
  <Field label="Unit (optional)">
    <Select name="unit_id" defaultValue="">
      <option value="">Whole property</option>
      {units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
    </Select>
  </Field>
);

export async function UtilitiesCard({ supabase, propertyId, units }: { supabase: SupabaseClient; propertyId: string; units: UnitOpt[] }) {
  const { data } = await supabase.from("property_utilities").select("id, utility, provider, account_number, paid_by, unit_id").eq("property_id", propertyId).order("utility");
  const label = new Map(units.map((u) => [u.id, u.label]));
  return (
    <Card title="Utilities">
      <Table head={["Utility", "Provider", "Account", "Paid by", ""]} empty={!data?.length && <EmptyState>No utilities recorded.</EmptyState>}>
        {(data ?? []).map((u) => (
          <tr key={u.id}>
            <Td className="capitalize">{u.utility}{u.unit_id ? ` · ${label.get(u.unit_id) ?? ""}` : ""}</Td>
            <Td>{u.provider ?? "—"}</Td>
            <Td>{u.account_number ?? "—"}</Td>
            <Td><Badge tone={u.paid_by === "tenant" ? "zinc" : "amber"}>{u.paid_by}</Badge></Td>
            <Td className="text-right"><RemoveButton action={removeUtility} id={u.id} label={u.utility} /></Td>
          </tr>
        ))}
      </Table>
      <details className="mt-4">
        <summary className="cursor-pointer text-sm font-medium text-brand-700">Add a utility</summary>
        <ActionForm action={addUtility} submitLabel="Add utility" className="mt-3 grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="property_id" value={propertyId} />
          <Field label="Utility">
            <Select name="utility">{["electric", "gas", "water", "sewer", "trash", "internet", "cable", "other"].map((u) => <option key={u} value={u}>{u}</option>)}</Select>
          </Field>
          <Field label="Paid by"><Select name="paid_by" defaultValue="tenant"><option value="tenant">Tenant</option><option value="owner">Owner</option><option value="shared">Shared / billed back</option></Select></Field>
          <Field label="Provider"><Input name="provider" maxLength={120} /></Field>
          <Field label="Account number"><Input name="account_number" maxLength={60} /></Field>
          {unitSelect(units)}
        </ActionForm>
      </details>
    </Card>
  );
}

export async function AssetsCard({ supabase, propertyId, units, timeZone }: { supabase: SupabaseClient; propertyId: string; units: UnitOpt[]; timeZone: string }) {
  const { data } = await supabase.from("property_assets")
    .select("id, kind, name, brand, model, serial_number, installed_on, warranty_provider, warranty_expires, unit_id").eq("property_id", propertyId).order("name");
  const label = new Map(units.map((u) => [u.id, u.label]));
  const today = todayIso(timeZone);
  return (
    <Card title="Appliances, systems and warranties">
      <Table head={["Item", "Brand / model", "Serial", "Installed", "Warranty", ""]} empty={!data?.length && <EmptyState>Nothing recorded.</EmptyState>}>
        {(data ?? []).map((a) => (
          <tr key={a.id}>
            <Td className="font-medium">{a.name}{a.unit_id ? <span className="text-zinc-500"> · {label.get(a.unit_id)}</span> : null}</Td>
            <Td>{[a.brand, a.model].filter(Boolean).join(" ") || "—"}</Td>
            <Td>{a.serial_number ?? "—"}</Td>
            <Td>{shortDate(a.installed_on)}</Td>
            <Td>{a.warranty_expires ? <Badge tone={a.warranty_expires < today ? "zinc" : "green"}>{a.warranty_expires < today ? "Expired" : "Until"} {shortDate(a.warranty_expires)}</Badge> : "—"}</Td>
            <Td className="text-right"><RemoveButton action={removeAsset} id={a.id} label={a.name} /></Td>
          </tr>
        ))}
      </Table>
      <details className="mt-4">
        <summary className="cursor-pointer text-sm font-medium text-brand-700">Add an appliance or system</summary>
        <ActionForm action={addAsset} submitLabel="Add" className="mt-3 grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="property_id" value={propertyId} />
          <Field label="Name"><Input name="name" required maxLength={120} placeholder="e.g. Water heater" /></Field>
          <Field label="Kind"><Select name="kind"><option value="appliance">Appliance</option><option value="system">System (HVAC, roof…)</option><option value="fixture">Fixture</option><option value="other">Other</option></Select></Field>
          <Field label="Brand"><Input name="brand" maxLength={80} /></Field>
          <Field label="Model"><Input name="model" maxLength={80} /></Field>
          <Field label="Serial number"><Input name="serial_number" maxLength={80} /></Field>
          <Field label="Installed"><Input name="installed_on" type="date" /></Field>
          <Field label="Warranty provider"><Input name="warranty_provider" maxLength={120} /></Field>
          <Field label="Warranty expires"><Input name="warranty_expires" type="date" /></Field>
          {unitSelect(units)}
        </ActionForm>
      </details>
    </Card>
  );
}

export async function AccessCard({ supabase, propertyId, units }: { supabase: SupabaseClient; propertyId: string; units: UnitOpt[] }) {
  const { data } = await supabase.from("property_access").select("id, label, secret, notes, unit_id").eq("property_id", propertyId).order("label");
  const label = new Map(units.map((u) => [u.id, u.label]));
  return (
    <Card title="Keys and access codes">
      <p className="mb-3 text-xs text-zinc-500">Only owners, admins and bookkeepers can see these. Tenants and viewers can&apos;t.</p>
      <Table head={["What", "Code / location", "Notes", ""]} empty={!data?.length && <EmptyState>No keys or codes recorded.</EmptyState>}>
        {(data ?? []).map((a) => (
          <tr key={a.id}>
            <Td className="font-medium">{a.label}{a.unit_id ? <span className="text-zinc-500"> · {label.get(a.unit_id)}</span> : null}</Td>
            <Td>
              {a.secret ? (
                <details><summary className="cursor-pointer text-sm text-brand-700">Show</summary><code className="text-sm">{a.secret}</code></details>
              ) : "—"}
            </Td>
            <Td className="text-zinc-600">{a.notes ?? ""}</Td>
            <Td className="text-right"><RemoveButton action={removeAccess} id={a.id} label={a.label} /></Td>
          </tr>
        ))}
      </Table>
      <details className="mt-4">
        <summary className="cursor-pointer text-sm font-medium text-brand-700">Add a key or code</summary>
        <ActionForm action={addAccess} submitLabel="Save" className="mt-3 grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="property_id" value={propertyId} />
          <Field label="What it opens"><Input name="label" required maxLength={80} placeholder="e.g. Lockbox, garage, gate" /></Field>
          <Field label="Code or key location"><Input name="secret" maxLength={120} autoComplete="off" /></Field>
          <Field label="Notes"><Input name="notes" maxLength={500} /></Field>
          {unitSelect(units)}
        </ActionForm>
      </details>
    </Card>
  );
}
