import type { SupabaseClient } from "@supabase/supabase-js";

export interface FormerBalance {
  leaseId: string;
  place: string;
  movedOut: string | null;
  tenants: { id: string; name: string }[];
  owedCents: number;
}

/** Ended leases that still have a balance due, largest first. The rent roll only covers current leases. */
export async function formerTenantsOwing(supabase: SupabaseClient, workspaceId: string): Promise<FormerBalance[]> {
  const { data, error } = await supabase.from("lease_balances").select("lease_id, balance_due_cents").gt("balance_due_cents", 0);
  if (error) throw new Error(error.message);
  if (!data.length) return [];
  const owed = new Map(data.map((b) => [b.lease_id as string, Number(b.balance_due_cents)]));
  const { data: leases, error: leaseError } = await supabase.from("leases")
    .select("id, end_date, move_out_date, units(label, properties(name)), lease_tenants(is_primary, tenants(id, first_name, last_name))")
    .eq("workspace_id", workspaceId).eq("status", "ended").in("id", [...owed.keys()]);
  if (leaseError) throw new Error(leaseError.message);
  return (leases as unknown as {
    id: string; end_date: string | null; move_out_date: string | null; units: { label: string; properties: { name: string } };
    lease_tenants: { is_primary: boolean; tenants: { id: string; first_name: string; last_name: string } }[];
  }[]).map((l) => ({
    leaseId: l.id,
    place: `${l.units.properties.name} ${l.units.label}`,
    movedOut: l.move_out_date ?? l.end_date,
    tenants: l.lease_tenants.sort((a, b) => Number(b.is_primary) - Number(a.is_primary)).map((t) => ({ id: t.tenants.id, name: `${t.tenants.first_name} ${t.tenants.last_name}` })),
    owedCents: owed.get(l.id)!,
  })).sort((a, b) => b.owedCents - a.owedCents);
}
