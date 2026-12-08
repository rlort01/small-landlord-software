import "server-only";
import type { WalkItem } from "@/components/inspection-walkthrough";
import { requireWorkspace } from "@/lib/auth";
import type { INSPECTION_KINDS } from "@/lib/inspections";

export interface InspectionRecord {
  id: string; kind: keyof typeof INSPECTION_KINDS; status: string; inspection_date: string; inspector_name: string | null;
  notes: string | null; tenant_present: boolean; completed_at: string | null; property_id: string; unit_id: string | null; lease_id: string | null;
  properties: { name: string; address_line1: string; address_line2: string | null; city: string; state: string; postal_code: string } | null;
  units: { label: string } | null;
}

/** Loads an inspection with its checklist, signed photo URLs and the lease's tenants. */
export async function loadInspection(id: string) {
  const { supabase, workspace } = await requireWorkspace();
  const { data: insp } = await supabase.from("inspections")
    .select("id, kind, status, inspection_date, inspector_name, notes, tenant_present, completed_at, property_id, unit_id, lease_id, properties(name, address_line1, address_line2, city, state, postal_code), units(label)")
    .eq("id", id).maybeSingle();
  if (!insp) return null;
  const [items, photos, lease] = await Promise.all([
    supabase.from("inspection_items").select("id, area, item, condition, notes").eq("inspection_id", id).order("sort_order"),
    supabase.from("inspection_photos").select("id, item_id, storage_path").eq("inspection_id", id).order("created_at"),
    insp.lease_id
      ? supabase.from("lease_tenants").select("tenants(first_name, last_name)").eq("lease_id", insp.lease_id)
      : Promise.resolve({ data: [] as { tenants: unknown }[] }),
  ]);
  const paths = (photos.data ?? []).map((p) => p.storage_path);
  const signed = paths.length ? (await supabase.storage.from("documents").createSignedUrls(paths, 3600)).data ?? [] : [];
  const url = new Map(signed.map((s) => [s.path, s.signedUrl]));
  const tenants = ((lease.data ?? []) as { tenants: { first_name: string; last_name: string } | null }[])
    .map((r) => r.tenants).filter(Boolean).map((t) => `${t!.first_name} ${t!.last_name}`);
  return {
    workspace,
    insp: insp as unknown as InspectionRecord,
    items: (items.data ?? []) as WalkItem[],
    photos: (photos.data ?? []).map((p) => ({ id: p.id, item_id: p.item_id, url: url.get(p.storage_path) ?? null })),
    tenants,
  };
}

