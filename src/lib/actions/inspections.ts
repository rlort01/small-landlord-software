"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireWorkspace } from "@/lib/auth";
import { type ActionState, FormError, handle, isoDate, requiredText, text, uuid } from "@/lib/forms";
import { CONDITIONS, INSPECTION_KINDS, type InspectionKind, defaultChecklist } from "@/lib/inspections";

const UUID = /^[0-9a-f-]{36}$/i;

function refresh(id?: string) {
  revalidatePath("/app/inspections", "layout");
  if (id) revalidatePath(`/app/inspections/${id}`);
}

/** Starts an inspection with the default checklist for the unit (or whole property). */
export async function createInspection(_prev: ActionState, form: FormData): Promise<ActionState> {
  let newId: string | null = null;
  const res = await handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const where = requiredText(form, "where", 40);
    const kind = requiredText(form, "kind", 20) as InspectionKind;
    if (!(kind in INSPECTION_KINDS)) throw new FormError("Choose an inspection type");
    const [scope, id] = where.split(":");
    if (!UUID.test(id ?? "") || (scope !== "p" && scope !== "u")) throw new FormError("Choose a property or unit");

    let propertyId = id;
    let unitId: string | null = null;
    let beds: number | null = null;
    let baths: number | null = null;
    let leaseId: string | null = null;
    if (scope === "u") {
      const { data: u } = await supabase.from("units").select("id, property_id, bedrooms, bathrooms").eq("id", id).maybeSingle();
      if (!u) throw new FormError("Choose a valid unit");
      propertyId = u.property_id; unitId = u.id; beds = u.bedrooms; baths = u.bathrooms;
      const { data: lease } = await supabase.from("leases").select("id").eq("unit_id", id).eq("status", "active").limit(1).maybeSingle();
      leaseId = lease?.id ?? null;
    } else {
      const { data: p } = await supabase.from("properties").select("id, units(bedrooms, bathrooms)").eq("id", id).maybeSingle();
      if (!p) throw new FormError("Choose a valid property");
      const units = (p.units ?? []) as { bedrooms: number | null; bathrooms: number | null }[];
      if (units.length === 1) { beds = units[0].bedrooms; baths = units[0].bathrooms; }
    }

    const { data: insp, error } = await supabase.from("inspections").insert({
      workspace_id: workspace.id, property_id: propertyId, unit_id: unitId, lease_id: leaseId, kind,
      inspection_date: isoDate(form, "inspection_date") ?? undefined,
      inspector_name: text(form, "inspector_name", { max: 120 }),
    }).select("id").single();
    if (error) throw error;

    const items = defaultChecklist({ kind, bedrooms: beds, bathrooms: baths, includeExterior: scope === "p" || form.get("include_exterior") === "on" });
    if (items.length) {
      const { error: itemsError } = await supabase.from("inspection_items")
        .insert(items.map((i) => ({ ...i, workspace_id: workspace.id, inspection_id: insp.id })));
      if (itemsError) throw itemsError;
    }
    newId = insp.id;
  });
  if (newId) {
    refresh();
    redirect(`/app/inspections/${newId}`);
  }
  return res;
}

/** Autosave for one checklist row (condition and/or notes). */
export async function saveInspectionItem(itemId: string, patch: { condition?: string | null; notes?: string | null }): Promise<ActionState> {
  return handle(async () => {
    if (!UUID.test(itemId)) throw new FormError("Item not found");
    const { supabase } = await requireWorkspace();
    const update: Record<string, string | null> = {};
    if (patch.condition !== undefined) {
      if (patch.condition !== null && !(patch.condition in CONDITIONS)) throw new FormError("Choose a condition");
      update.condition = patch.condition;
    }
    if (patch.notes !== undefined) {
      const n = (patch.notes ?? "").trim();
      if (n.length > 2000) throw new FormError("Notes are too long");
      update.notes = n || null;
    }
    const { error } = await supabase.from("inspection_items").update(update).eq("id", itemId);
    if (error) throw error;
    return { ok: "Saved" };
  });
}

export async function addInspectionItem(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const inspectionId = uuid(form, "inspection_id", { required: true })!;
    const { data: last } = await supabase.from("inspection_items").select("sort_order")
      .eq("inspection_id", inspectionId).order("sort_order", { ascending: false }).limit(1).maybeSingle();
    const { error } = await supabase.from("inspection_items").insert({
      workspace_id: workspace.id, inspection_id: inspectionId,
      area: requiredText(form, "area", 80), item: requiredText(form, "item", 120),
      sort_order: (last?.sort_order ?? 0) + 10,
    });
    if (error) throw error;
    refresh(inspectionId);
    return { ok: "Added." };
  });
}

export async function removeInspectionItem(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { data: photos } = await supabase.from("inspection_photos").select("storage_path").eq("item_id", id);
    const { error } = await supabase.from("inspection_items").delete().eq("id", id);
    if (error) throw error;
    if (photos?.length) await supabase.storage.from("documents").remove(photos.map((p) => p.storage_path));
    refresh();
    return { ok: "Removed." };
  });
}

/** Records photos the browser already uploaded under <workspace>/inspections/<id>/. */
export async function addInspectionPhotos(inspectionId: string, itemId: string | null, paths: string[]): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    if (!UUID.test(inspectionId) || (itemId && !UUID.test(itemId))) throw new FormError("Inspection not found");
    const prefix = `${workspace.id}/inspections/${inspectionId}/`;
    const clean = paths.filter((p) => typeof p === "string" && p.startsWith(prefix) && !p.includes("..")).slice(0, 20);
    if (!clean.length) throw new FormError("No photos to add");
    const { error } = await supabase.from("inspection_photos")
      .insert(clean.map((p) => ({ workspace_id: workspace.id, inspection_id: inspectionId, item_id: itemId, storage_path: p })));
    if (error) throw error;
    refresh(inspectionId);
    return { ok: clean.length === 1 ? "Photo added." : `${clean.length} photos added.` };
  });
}

export async function removeInspectionPhoto(id: string): Promise<ActionState> {
  return handle(async () => {
    if (!UUID.test(id)) throw new FormError("Photo not found");
    const { supabase } = await requireWorkspace();
    const { data } = await supabase.from("inspection_photos").delete().eq("id", id).select("storage_path, inspection_id").maybeSingle();
    if (data) {
      await supabase.storage.from("documents").remove([data.storage_path]);
      refresh(data.inspection_id);
    }
    return { ok: "Photo removed." };
  });
}

export async function updateInspection(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { error } = await supabase.from("inspections").update({
      inspector_name: text(form, "inspector_name", { max: 120 }),
      notes: text(form, "notes", { max: 8000 }),
      tenant_present: form.get("tenant_present") === "on",
      inspection_date: isoDate(form, "inspection_date", { required: true }),
    }).eq("id", id);
    if (error) throw error;
    refresh(id);
    return { ok: "Saved." };
  });
}

export async function setInspectionStatus(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const complete = form.get("status") === "completed";
    const { error } = await supabase.from("inspections").update(
      complete ? { status: "completed", completed_at: new Date().toISOString() } : { status: "in_progress", completed_at: null },
    ).eq("id", id);
    if (error) throw error;
    refresh(id);
    return { ok: complete ? "Inspection completed." : "Reopened for edits." };
  });
}

export async function deleteInspection(_prev: ActionState, form: FormData): Promise<ActionState> {
  const res = await handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { data: photos } = await supabase.from("inspection_photos").select("storage_path").eq("inspection_id", id);
    const { error } = await supabase.from("inspections").delete().eq("id", id);
    if (error) throw error;
    if (photos?.length) await supabase.storage.from("documents").remove(photos.map((p) => p.storage_path));
  });
  if (res?.error) return res;
  refresh();
  redirect("/app/inspections");
}
