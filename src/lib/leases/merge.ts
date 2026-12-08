import "server-only";
import type { requireWorkspace } from "@/lib/auth";
import { money, shortDate } from "@/lib/format";
import type { MergeField } from "./template";

type Supabase = Awaited<ReturnType<typeof requireWorkspace>>["supabase"];

type LeaseForDoc = {
  id: string; start_date: string; end_date: string | null; rent_cents: number; rent_due_day: number; deposit_cents: number;
  late_fee_type: string; late_fee_amount: number; late_fee_grace_days: number;
  units: { label: string; properties: { name: string; address_line1: string; address_line2: string | null; city: string; state: string; postal_code: string; entities: { name: string } } };
  lease_tenants: { tenants: { first_name: string; last_name: string; email: string | null } }[];
};

/** The merge-field values for a lease (owner, tenants, address, rent, deposit…), or null if not found. */
export async function leaseMergeValues(supabase: Supabase, leaseId: string): Promise<Record<MergeField | "balance_due", string> | null> {
  const [{ data }, { data: bal }] = await Promise.all([
    supabase.from("leases")
      .select(`id, start_date, end_date, rent_cents, rent_due_day, deposit_cents, late_fee_type, late_fee_amount, late_fee_grace_days,
               units(label, properties(name, address_line1, address_line2, city, state, postal_code, entities(name))),
               lease_tenants(tenants(first_name, last_name, email))`)
      .eq("id", leaseId).maybeSingle(),
    supabase.from("lease_balances").select("balance_due_cents").eq("lease_id", leaseId).maybeSingle(),
  ]);
  if (!data) return null;
  const l = data as unknown as LeaseForDoc;
  const p = l.units.properties;
  const fee = l.late_fee_type === "none" ? "$0" : l.late_fee_type === "flat" ? money(l.late_fee_amount) : `${l.late_fee_amount / 100}% of the monthly rent`;
  return {
    date: shortDate(new Date().toISOString()),
    owner_name: p.entities.name,
    tenant_names: l.lease_tenants.map((lt) => `${lt.tenants.first_name} ${lt.tenants.last_name}`).join(", "),
    property_name: p.name,
    property_address: [p.address_line1, p.address_line2, `${p.city}, ${p.state} ${p.postal_code}`].filter(Boolean).join(", "),
    unit_label: l.units.label,
    start_date: shortDate(l.start_date),
    end_date: l.end_date ? shortDate(l.end_date) : "(month to month)",
    rent: money(l.rent_cents),
    rent_due_day: String(l.rent_due_day),
    deposit: money(l.deposit_cents),
    late_fee: fee,
    grace_days: String(l.late_fee_grace_days),
    state: p.state,
    balance_due: money(Math.max(0, Number(bal?.balance_due_cents ?? 0))),
  };
}
