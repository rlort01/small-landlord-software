"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { requireWorkspace } from "@/lib/auth";
import { type ActionState, FormError, dollars, handle, integer, isoDate, requiredText, text, uuid } from "@/lib/forms";
import { appUrl, sendEmail } from "@/lib/integrations/email";
import { PRODUCT_NAME } from "@/lib/config";
import { sandboxScreening } from "@/lib/screening";

// ---------------------------------------------------------------------------
// Small parsing helpers
// ---------------------------------------------------------------------------
function optionalInt(form: FormData, name: string, min: number, max: number): number | null {
  return text(form, name, { max: 12 }) === null ? null : integer(form, name, min, max);
}

function percentBp(form: FormData, name: string): number | null {
  const v = text(form, name, { max: 10 });
  if (v === null) return null;
  const n = Number(v.replace(/%/g, ""));
  if (!Number.isFinite(n) || n < 0 || n > 50) throw new FormError("Interest rate must be a percentage like 6.5");
  return Math.round(n * 100);
}

function oneOf(form: FormData, name: string, allowed: readonly string[], fallback: string | null): string | null {
  const v = text(form, name, { max: 40 });
  if (v === null) return fallback;
  if (!allowed.includes(v)) throw new FormError("Choose a valid option");
  return v;
}

function last4(form: FormData, name: string, pattern: RegExp, label: string): string | null {
  const v = text(form, name, { max: 40 });
  if (v === null) return null;
  const tail = v.replace(/[\s-]/g, "").slice(-4);
  if (!pattern.test(tail)) throw new FormError(`${label}: enter only the last 4 characters`);
  return tail;
}

async function removeFrom(table: string, form: FormData, path: string): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { error } = await supabase.from(table).delete().eq("id", id);
    if (error) throw error;
    revalidatePath(path, "layout");
    return { ok: "Removed." };
  });
}

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------
export async function updatePropertyDetails(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const state = requiredText(form, "state", 2).toUpperCase();
    if (!/^[A-Z]{2}$/.test(state)) throw new FormError("State must be a two-letter code");
    const { error } = await supabase.from("properties").update({
      name: requiredText(form, "name", 100),
      property_type: oneOf(form, "property_type", ["single_family", "multi_family", "condo", "townhouse", "mobile_home", "other"], "single_family"),
      address_line1: requiredText(form, "address_line1", 200),
      address_line2: text(form, "address_line2", { max: 200 }),
      city: requiredText(form, "city", 100),
      state,
      postal_code: requiredText(form, "postal_code", 10),
      year_built: optionalInt(form, "year_built", 1700, 2100),
      square_feet: optionalInt(form, "square_feet", 1, 10_000_000),
      parcel_number: text(form, "parcel_number", { max: 60 }),
      purchase_date: isoDate(form, "purchase_date"),
      purchase_price_cents: dollars(form, "purchase_price", { allowZero: true }),
      mortgage_lender: text(form, "mortgage_lender", { max: 120 }),
      mortgage_payment_cents: dollars(form, "mortgage_payment", { allowZero: true }),
      mortgage_balance_cents: dollars(form, "mortgage_balance", { allowZero: true }),
      mortgage_rate_bp: percentBp(form, "mortgage_rate"),
      mortgage_maturity_date: isoDate(form, "mortgage_maturity_date"),
      insurance_carrier: text(form, "insurance_carrier", { max: 120 }),
      insurance_policy_number: text(form, "insurance_policy_number", { max: 60 }),
      insurance_premium_cents: dollars(form, "insurance_premium", { allowZero: true }),
      insurance_renewal_date: isoDate(form, "insurance_renewal_date"),
      property_tax_annual_cents: dollars(form, "property_tax_annual", { allowZero: true }),
      property_tax_due_date: isoDate(form, "property_tax_due_date"),
      hoa_name: text(form, "hoa_name", { max: 120 }),
      hoa_dues_cents: dollars(form, "hoa_dues", { allowZero: true }),
      hoa_contact: text(form, "hoa_contact", { max: 200 }),
      city_rules_note: text(form, "city_rules_note", { max: 1000 }),
      notes: text(form, "notes", { max: 4000 }),
    }).eq("id", id);
    if (error) throw error;
    revalidatePath(`/app/properties/${id}`);
    return { ok: "Property details saved." };
  });
}

export async function updateUnitDetails(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const num = (name: string) => {
      const v = text(form, name, { max: 6 });
      if (v === null) return null;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 50 || Math.round(n * 2) !== n * 2) throw new FormError("Beds and baths must be whole or half numbers");
      return n;
    };
    const { error } = await supabase.from("units").update({
      label: requiredText(form, "label", 50),
      bedrooms: num("bedrooms"),
      bathrooms: num("bathrooms"),
      square_feet: optionalInt(form, "square_feet", 1, 1_000_000),
      market_rent_cents: dollars(form, "market_rent", { allowZero: true }),
      notes: text(form, "notes", { max: 4000 }),
    }).eq("id", id);
    if (error) throw error;
    revalidatePath(`/app/units/${id}`);
    return { ok: "Unit saved." };
  });
}

export async function addUtility(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const propertyId = uuid(form, "property_id", { required: true })!;
    const { error } = await supabase.from("property_utilities").insert({
      workspace_id: workspace.id,
      property_id: propertyId,
      unit_id: uuid(form, "unit_id"),
      utility: oneOf(form, "utility", ["electric", "gas", "water", "sewer", "trash", "internet", "cable", "other"], "electric"),
      provider: text(form, "provider", { max: 120 }),
      account_number: text(form, "account_number", { max: 60 }),
      paid_by: oneOf(form, "paid_by", ["owner", "tenant", "shared"], "tenant"),
      notes: text(form, "notes", { max: 500 }),
    });
    if (error) throw error;
    revalidatePath(`/app/properties/${propertyId}`);
    return { ok: "Utility added." };
  });
}
export async function removeUtility(_prev: ActionState, form: FormData) { return removeFrom("property_utilities", form, "/app/properties"); }

export async function addAsset(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const propertyId = uuid(form, "property_id", { required: true })!;
    const { error } = await supabase.from("property_assets").insert({
      workspace_id: workspace.id,
      property_id: propertyId,
      unit_id: uuid(form, "unit_id"),
      kind: oneOf(form, "kind", ["appliance", "system", "fixture", "other"], "appliance"),
      name: requiredText(form, "name", 120),
      brand: text(form, "brand", { max: 80 }),
      model: text(form, "model", { max: 80 }),
      serial_number: text(form, "serial_number", { max: 80 }),
      installed_on: isoDate(form, "installed_on"),
      warranty_provider: text(form, "warranty_provider", { max: 120 }),
      warranty_expires: isoDate(form, "warranty_expires"),
      notes: text(form, "notes", { max: 500 }),
    });
    if (error) throw error;
    revalidatePath(`/app/properties/${propertyId}`);
    return { ok: "Added." };
  });
}
export async function removeAsset(_prev: ActionState, form: FormData) { return removeFrom("property_assets", form, "/app/properties"); }

export async function addAccess(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const propertyId = uuid(form, "property_id", { required: true })!;
    const { error } = await supabase.from("property_access").insert({
      workspace_id: workspace.id,
      property_id: propertyId,
      unit_id: uuid(form, "unit_id"),
      label: requiredText(form, "label", 80),
      secret: text(form, "secret", { max: 120 }),
      notes: text(form, "notes", { max: 500 }),
    });
    if (error) throw error;
    revalidatePath(`/app/properties/${propertyId}`);
    return { ok: "Saved." };
  });
}
export async function removeAccess(_prev: ActionState, form: FormData) { return removeFrom("property_access", form, "/app/properties"); }

// ---------------------------------------------------------------------------
// Tenants
// ---------------------------------------------------------------------------
export async function updateTenantDetails(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const idType = oneOf(form, "id_type", ["ssn", "itin", "drivers_license", "passport", "other"], null);
    const { error } = await supabase.from("tenants").update({
      first_name: requiredText(form, "first_name", 80),
      last_name: requiredText(form, "last_name", 80),
      email: text(form, "email", { max: 200 })?.toLowerCase() ?? null,
      phone: text(form, "phone", { max: 30 }),
      alt_phone: text(form, "alt_phone", { max: 30 }),
      preferred_contact: oneOf(form, "preferred_contact", ["email", "phone", "text"], "email"),
      date_of_birth: isoDate(form, "date_of_birth"),
      id_type: idType,
      id_last4: idType ? last4(form, "id_last4", /^[0-9A-Za-z]{4}$/, "ID") : null,
      employer: text(form, "employer", { max: 120 }),
      job_title: text(form, "job_title", { max: 120 }),
      employer_phone: text(form, "employer_phone", { max: 30 }),
      monthly_income_cents: dollars(form, "monthly_income", { allowZero: true }),
      employment_start: isoDate(form, "employment_start"),
      emergency_name: text(form, "emergency_name", { max: 120 }),
      emergency_phone: text(form, "emergency_phone", { max: 30 }),
      emergency_relationship: text(form, "emergency_relationship", { max: 60 }),
      forwarding_address: text(form, "forwarding_address", { max: 300 }),
      notes: text(form, "notes", { max: 4000 }),
    }).eq("id", id);
    if (error) throw error;
    revalidatePath(`/app/tenants/${id}`);
    return { ok: "Tenant saved." };
  });
}

export async function addVehicle(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const tenantId = uuid(form, "tenant_id", { required: true })!;
    const plateState = text(form, "plate_state", { max: 2 })?.toUpperCase() ?? null;
    if (plateState && !/^[A-Z]{2}$/.test(plateState)) throw new FormError("Plate state must be a two-letter code");
    const { error } = await supabase.from("tenant_vehicles").insert({
      workspace_id: workspace.id, tenant_id: tenantId,
      make: text(form, "make", { max: 40 }), model: text(form, "model", { max: 40 }),
      year: optionalInt(form, "year", 1900, 2100), color: text(form, "color", { max: 30 }),
      plate: text(form, "plate", { max: 12 })?.toUpperCase() ?? null, plate_state: plateState,
      parking_spot: text(form, "parking_spot", { max: 20 }),
    });
    if (error) throw error;
    revalidatePath(`/app/tenants/${tenantId}`);
    return { ok: "Vehicle added." };
  });
}
export async function removeVehicle(_prev: ActionState, form: FormData) { return removeFrom("tenant_vehicles", form, "/app/tenants"); }

export async function addPet(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const tenantId = uuid(form, "tenant_id", { required: true })!;
    const weight = text(form, "weight_lbs", { max: 6 });
    if (weight !== null && !(Number(weight) >= 0 && Number(weight) < 1000)) throw new FormError("Weight must be a number of pounds");
    const { error } = await supabase.from("tenant_pets").insert({
      workspace_id: workspace.id, tenant_id: tenantId,
      name: text(form, "name", { max: 60 }),
      kind: oneOf(form, "kind", ["dog", "cat", "bird", "fish", "reptile", "other"], "dog"),
      breed: text(form, "breed", { max: 60 }),
      weight_lbs: weight === null ? null : Number(weight),
      is_assistance_animal: form.get("is_assistance_animal") === "on",
      vaccinated: form.get("vaccinated") === "on",
      notes: text(form, "notes", { max: 500 }),
    });
    if (error) throw error;
    revalidatePath(`/app/tenants/${tenantId}`);
    return { ok: "Pet added." };
  });
}
export async function removePet(_prev: ActionState, form: FormData) { return removeFrom("tenant_pets", form, "/app/tenants"); }

export async function addOccupant(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const leaseId = uuid(form, "lease_id", { required: true })!;
    const { error } = await supabase.from("lease_occupants").insert({
      workspace_id: workspace.id, lease_id: leaseId,
      name: requiredText(form, "name", 120),
      relationship: text(form, "relationship", { max: 60 }),
      date_of_birth: isoDate(form, "date_of_birth"),
    });
    if (error) throw error;
    revalidatePath(`/app/leases/${leaseId}`);
    return { ok: "Occupant added." };
  });
}
export async function removeOccupant(_prev: ActionState, form: FormData) { return removeFrom("lease_occupants", form, "/app/leases"); }

/** Adds an existing or new tenant to a lease as a co-tenant. */
export async function addCoTenant(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const leaseId = uuid(form, "lease_id", { required: true })!;
    let tenantId = uuid(form, "tenant_id");
    if (!tenantId) {
      const { data, error } = await supabase.from("tenants").insert({
        workspace_id: workspace.id,
        first_name: requiredText(form, "first_name", 80),
        last_name: requiredText(form, "last_name", 80),
        email: text(form, "email", { max: 200 })?.toLowerCase() ?? null,
        phone: text(form, "phone", { max: 30 }),
      }).select("id").single();
      if (error) throw error;
      tenantId = data.id as string;
    }
    const { error } = await supabase.from("lease_tenants").insert({ lease_id: leaseId, tenant_id: tenantId, workspace_id: workspace.id, is_primary: false });
    if (error) {
      if (/duplicate key/.test(error.message)) throw new FormError("That tenant is already on this lease.");
      throw error;
    }
    revalidatePath(`/app/leases/${leaseId}`);
    return { ok: "Co-tenant added." };
  });
}

export async function logCommunication(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const tenantId = uuid(form, "tenant_id");
    const propertyId = uuid(form, "property_id");
    if (!tenantId && !propertyId) throw new FormError("Choose a tenant or property");
    const when = text(form, "occurred_at", { max: 20 });
    const { error } = await supabase.from("communications").insert({
      workspace_id: workspace.id, tenant_id: tenantId, property_id: propertyId,
      channel: oneOf(form, "channel", ["call", "email", "text", "letter", "in_person", "portal", "other"], "call"),
      direction: oneOf(form, "direction", ["inbound", "outbound"], "outbound"),
      subject: text(form, "subject", { max: 200 }),
      body: text(form, "body", { max: 8000 }),
      occurred_at: when ? new Date(when).toISOString() : new Date().toISOString(),
    });
    if (error) throw error;
    if (tenantId) revalidatePath(`/app/tenants/${tenantId}`);
    return { ok: "Logged." };
  });
}

/** Emails the tenant a link to the portal (or returns the link to share when email isn't set up). */
export async function inviteToPortal(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const tenantId = uuid(form, "tenant_id", { required: true })!;
    const { data: t } = await supabase.from("tenants").select("id, first_name, email").eq("id", tenantId).maybeSingle();
    if (!t) throw new FormError("Tenant not found");
    if (!t.email) throw new FormError("Add the tenant's email address first.");
    const origin = (await headers()).get("origin") ?? appUrl();
    const link = `${origin}/login?next=/portal`;
    const sent = await sendEmail(t.email, `${workspace.name} invited you to the ${PRODUCT_NAME} resident portal`,
      `Hi ${t.first_name},\n\nYou can now pay rent, see your balance, request maintenance and sign documents online.\n\nCreate your account with this email address (${t.email}) here:\n${link}\n\nThanks,\n${workspace.name}`);
    await supabase.from("communications").insert({
      workspace_id: workspace.id, tenant_id: tenantId, channel: "email", direction: "outbound",
      subject: "Resident portal invite", body: sent ? `Invite emailed to ${t.email}` : `Invite link shared manually: ${link}`,
    });
    revalidatePath(`/app/tenants/${tenantId}`);
    return { ok: sent ? `Invite emailed to ${t.email}.` : `Email isn't set up yet. Send ${t.first_name} this link and ask them to sign up with ${t.email}: ${link}` };
  });
}

// ---------------------------------------------------------------------------
// Documents (file already uploaded to storage by the browser)
// ---------------------------------------------------------------------------
const DOC_CATEGORIES = ["lease", "notice", "insurance", "inspection", "photo", "receipt", "identification", "tax", "mortgage", "warranty", "other"] as const;

export async function recordDocuments(input: {
  files: { path: string; name: string; contentType: string; size: number }[];
  propertyId?: string; unitId?: string; leaseId?: string; tenantId?: string;
  category: string; visibleToTenant: boolean;
}): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    if (!(DOC_CATEGORIES as readonly string[]).includes(input.category)) throw new FormError("Choose a valid category");
    const prefix = `${workspace.id}/`;
    if (!input.files.length || input.files.length > 20 || input.files.some((f) => !f.path.startsWith(prefix) || f.path.includes(".."))) {
      throw new FormError("Those files could not be saved.");
    }
    const { error } = await supabase.from("documents").insert(input.files.map((f) => ({
      workspace_id: workspace.id,
      property_id: input.propertyId ?? null, unit_id: input.unitId ?? null,
      lease_id: input.leaseId ?? null, tenant_id: input.tenantId ?? null,
      category: input.category, name: f.name.slice(0, 200), storage_path: f.path,
      content_type: f.contentType.slice(0, 100), size_bytes: f.size,
      visible_to_tenant: input.visibleToTenant,
    })));
    if (error) throw error;
    revalidatePath("/app", "layout");
    return { ok: `${input.files.length} file${input.files.length === 1 ? "" : "s"} saved.` };
  });
}

export async function removeDocument(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { data: doc } = await supabase.from("documents").select("storage_path").eq("id", id).maybeSingle();
    if (!doc) throw new FormError("Document not found");
    const { error } = await supabase.from("documents").delete().eq("id", id);
    if (error) throw error;
    await supabase.storage.from("documents").remove([doc.storage_path]);
    revalidatePath("/app", "layout");
    return { ok: "Removed." };
  });
}

export async function toggleDocumentSharing(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { data: doc } = await supabase.from("documents").select("visible_to_tenant").eq("id", id).maybeSingle();
    if (!doc) throw new FormError("Document not found");
    const { error } = await supabase.from("documents").update({ visible_to_tenant: !doc.visible_to_tenant }).eq("id", id);
    if (error) throw error;
    revalidatePath("/app", "layout");
    return { ok: doc.visible_to_tenant ? "No longer shared." : "Shared with the tenant." };
  });
}

// ---------------------------------------------------------------------------
// Screening (sandbox provider)
// ---------------------------------------------------------------------------
export async function requestScreening(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const tenantId = uuid(form, "tenant_id");
    let name = text(form, "applicant_name", { max: 120 });
    let email = text(form, "applicant_email", { max: 200 });
    if (tenantId) {
      const { data: t } = await supabase.from("tenants").select("first_name, last_name, email").eq("id", tenantId).maybeSingle();
      if (!t) throw new FormError("Tenant not found");
      name = `${t.first_name} ${t.last_name}`;
      email = email ?? t.email;
    }
    if (!name) throw new FormError("Enter the applicant's name");
    if (form.get("consent") !== "on") throw new FormError("Confirm the applicant gave written permission for a screening report.");
    const result = sandboxScreening(name);
    const { error } = await supabase.from("screening_requests").insert({
      workspace_id: workspace.id, tenant_id: tenantId, property_id: uuid(form, "property_id"),
      applicant_name: name, applicant_email: email, provider: "sandbox", status: "completed",
      credit_score: result.creditScore, recommendation: result.recommendation, summary: result.summary,
      completed_at: new Date().toISOString(),
    });
    if (error) throw error;
    revalidatePath("/app/screening");
    if (tenantId) revalidatePath(`/app/tenants/${tenantId}`);
    return { ok: "Sample screening report ready (sandbox)." };
  });
}
