"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser, requireWorkspace } from "@/lib/auth";
import { isServedState, notServedMessage } from "@/lib/launch-states";
import { type ActionState, FormError, dollars, handle, integer, isoDate, requiredText, text, uuid } from "@/lib/forms";

const ENTITY_TYPES = ["individual", "llc", "partnership", "corporation", "trust"] as const;
const PROPERTY_TYPES = ["single_family", "multi_family", "condo", "townhouse", "mobile_home", "other"] as const;

function oneOf<T extends readonly string[]>(value: string | null, allowed: T, fallback: T[number]): T[number] {
  if (value === null) return fallback;
  if (!(allowed as readonly string[]).includes(value)) throw new FormError("Choose a valid option");
  return value as T[number];
}

function state(form: FormData): string {
  const s = requiredText(form, "state", 2).toUpperCase();
  if (!/^[A-Z]{2}$/.test(s)) throw new FormError("State must be a two-letter code");
  if (!isServedState(s)) throw new FormError(notServedMessage(s));
  return s;
}

/** First run: create the workspace and the first entity that owns property. */
export async function completeOnboarding(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireUser();
    const workspaceName = requiredText(form, "workspace_name", 100);
    const entityName = text(form, "entity_name", { max: 100 }) ?? workspaceName;
    const entityType = oneOf(text(form, "entity_type"), ENTITY_TYPES, "individual");
    // New owners tell us where their rentals are; we don't serve every state yet.
    const rentalState = requiredText(form, "rental_state", 2).toUpperCase();
    if (!isServedState(rentalState)) {
      throw new FormError(`${notServedMessage(rentalState)} Check back later as we add states.`);
    }

    const { data: existing } = await supabase.from("workspaces").select("id").order("created_at").limit(1).maybeSingle();
    let workspaceId = existing?.id as string | undefined;
    if (!workspaceId) {
      const { data, error } = await supabase.rpc("create_workspace", { p_name: workspaceName });
      if (error) throw error;
      workspaceId = data as string;
    }
    // Submitting twice (or coming back to this page) must not add a second owner.
    const { count } = await supabase
      .from("entities").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId);
    if (!count) {
      const { error } = await supabase
        .from("entities")
        .insert({ workspace_id: workspaceId, name: entityName, entity_type: entityType });
      if (error) throw error;
    }
    // Drop the browser's cached "no workspace yet, go to onboarding" redirect for /app.
    revalidatePath("/", "layout");
    redirect("/app/properties");
  });
}

export async function createEntity(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const { error } = await supabase.from("entities").insert({
      workspace_id: workspace.id,
      name: requiredText(form, "name", 100),
      entity_type: oneOf(text(form, "entity_type"), ENTITY_TYPES, "llc"),
    });
    if (error) throw error;
    revalidatePath("/app/entities");
    return { ok: "Entity added. It has its own books and chart of accounts." };
  });
}

export async function createProperty(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const propertyType = oneOf(text(form, "property_type"), PROPERTY_TYPES, "single_family");
    const address1 = requiredText(form, "address_line1", 150);
    const { data, error } = await supabase
      .from("properties")
      .insert({
        workspace_id: workspace.id,
        entity_id: uuid(form, "entity_id", { required: true }),
        name: text(form, "name", { max: 100 }) ?? address1,
        property_type: propertyType,
        address_line1: address1,
        address_line2: text(form, "address_line2", { max: 150 }),
        city: requiredText(form, "city", 100),
        state: state(form),
        postal_code: requiredText(form, "postal_code", 10),
        purchase_date: isoDate(form, "purchase_date"),
        purchase_price_cents: dollars(form, "purchase_price"),
      })
      .select("id")
      .single();
    if (error) throw error;

    // Single-family style properties get their one unit automatically.
    const unitCount = integer(form, "unit_count", 1, 50, 1);
    const units = unitCount === 1
      ? [{ label: "Main" }]
      : Array.from({ length: unitCount }, (_, i) => ({ label: `Unit ${i + 1}` }));
    const { error: unitError } = await supabase
      .from("units")
      .insert(units.map((u) => ({ ...u, workspace_id: workspace.id, property_id: data.id })));
    if (unitError) {
      // The property itself is kept; the owner can add units on the property page.
      revalidatePath("/app/properties");
      redirect(`/app/properties/${data.id}?unit_error=1`);
    }
    revalidatePath("/app/properties");
    redirect(`/app/properties/${data.id}`);
  });
}

export async function createUnit(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const propertyId = uuid(form, "property_id", { required: true })!;
    const { error } = await supabase.from("units").insert({
      workspace_id: workspace.id,
      property_id: propertyId,
      label: requiredText(form, "label", 50),
      bedrooms: text(form, "bedrooms") ? Number(text(form, "bedrooms")) : null,
      bathrooms: text(form, "bathrooms") ? Number(text(form, "bathrooms")) : null,
      market_rent_cents: dollars(form, "market_rent"),
    });
    if (error) throw error;
    revalidatePath(`/app/properties/${propertyId}`);
    return { ok: "Unit added." };
  });
}

export async function createTenant(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const { error } = await supabase.from("tenants").insert({
      workspace_id: workspace.id,
      first_name: requiredText(form, "first_name", 80),
      last_name: requiredText(form, "last_name", 80),
      email: text(form, "email", { max: 200 }),
      phone: text(form, "phone", { max: 30 }),
    });
    if (error) throw error;
    revalidatePath("/app/tenants");
    return { ok: "Tenant added." };
  });
}

/**
 * Remove a unit from management. A unit with no leases and no ledger history
 * (added by mistake) is deleted. Anything else is archived: hidden from the
 * rent roll and door count, with its history kept for taxes.
 */
export async function removeUnit(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const unitId = uuid(form, "id", { required: true })!;
    const { data: unit, error: unitError } = await supabase
      .from("units").select("id, property_id").eq("id", unitId).maybeSingle();
    if (unitError) throw unitError;
    if (!unit) throw new FormError("That unit no longer exists.");

    const [leases, lines] = await Promise.all([
      supabase.from("leases").select("id", { count: "exact", head: true }).eq("unit_id", unitId),
      supabase.from("journal_lines").select("id", { count: "exact", head: true }).eq("unit_id", unitId),
    ]);
    if (leases.error) throw leases.error;
    if (lines.error) throw lines.error;

    let message: string;
    if ((leases.count ?? 0) === 0 && (lines.count ?? 0) === 0) {
      const { error } = await supabase.from("units").delete().eq("id", unitId);
      if (error) throw error;
      message = "Unit deleted.";
    } else {
      const { error } = await supabase.from("units").update({ archived_at: new Date().toISOString() }).eq("id", unitId);
      if (error) throw error;
      message = "Unit archived. Its leases and ledger are kept for your records.";
    }
    revalidatePath(`/app/properties/${unit.property_id}`);
    revalidatePath("/app/properties");
    revalidatePath("/app");
    return { ok: message };
  });
}

/** Bring an archived unit back under management (counts toward the door limit again). */
export async function restoreUnit(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const unitId = uuid(form, "id", { required: true })!;
    const { data, error } = await supabase
      .from("units").update({ archived_at: null }).eq("id", unitId).select("property_id").maybeSingle();
    if (error) throw error;
    if (!data) throw new FormError("That unit no longer exists.");
    revalidatePath(`/app/properties/${data.property_id}`);
    revalidatePath("/app/properties");
    revalidatePath("/app");
    return { ok: "Unit restored." };
  });
}

/**
 * Remove an owner entity. One with no ledger entries and no leases (added by
 * mistake) is deleted with its unused properties and units. Anything else is
 * archived together with its properties and units; its books are kept.
 */
export async function removeEntity(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const entityId = uuid(form, "id", { required: true })!;
    const { data: props, error: propsError } = await supabase
      .from("properties").select("id, units(id, leases(id))").eq("entity_id", entityId);
    if (propsError) throw propsError;
    const hasLeases = (props ?? []).some((p) =>
      (p.units as unknown as { leases: unknown[] }[]).some((u) => u.leases.length > 0));
    const entries = await supabase
      .from("journal_entries").select("id", { count: "exact", head: true }).eq("entity_id", entityId);
    if (entries.error) throw entries.error;

    let message: string;
    if (!hasLeases && (entries.count ?? 0) === 0) {
      const { error } = await supabase.from("entities").delete().eq("id", entityId);
      if (error) throw error;
      message = "Entity deleted.";
    } else {
      const { error } = await supabase.from("entities").update({ archived_at: new Date().toISOString() }).eq("id", entityId);
      if (error) throw error;
      message = "Entity archived with its properties. Its books are kept for your records.";
    }
    revalidatePath("/app/entities");
    revalidatePath("/app/properties");
    revalidatePath("/app");
    return { ok: message };
  });
}

/** Bring an archived entity back, with the properties and units archived along with it. */
export async function restoreEntity(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const entityId = uuid(form, "id", { required: true })!;
    const { data, error } = await supabase
      .from("entities").update({ archived_at: null }).eq("id", entityId).select("id").maybeSingle();
    if (error) throw error;
    if (!data) throw new FormError("That entity no longer exists.");
    revalidatePath("/app/entities");
    revalidatePath("/app/properties");
    revalidatePath("/app");
    return { ok: "Entity restored." };
  });
}
