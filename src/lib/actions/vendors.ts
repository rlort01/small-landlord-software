"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth";
import { TAX_CLASSIFICATIONS } from "@/lib/vendors";
import { type ActionState, FormError, handle, isoDate, requiredText, text, uuid } from "@/lib/forms";


function vendorFields(form: FormData) {
  const state = text(form, "state", { max: 2 })?.toUpperCase() ?? null;
  if (state && !/^[A-Z]{2}$/.test(state)) throw new FormError("State must be a two-letter code");
  const tin = text(form, "tin_last4", { max: 4 });
  if (tin && !/^\d{4}$/.test(tin)) throw new FormError("Enter only the last 4 digits of the TIN");
  const cls = text(form, "tax_classification");
  if (cls && !(cls in TAX_CLASSIFICATIONS)) throw new FormError("Choose a valid tax classification");
  return {
    name: requiredText(form, "name", 120),
    trade: text(form, "trade", { max: 80 }),
    contact_name: text(form, "contact_name", { max: 120 }),
    email: text(form, "email", { max: 200 }),
    phone: text(form, "phone", { max: 30 }),
    address_line1: text(form, "address_line1", { max: 200 }),
    address_line2: text(form, "address_line2", { max: 200 }),
    city: text(form, "city", { max: 100 }),
    state,
    postal_code: text(form, "postal_code", { max: 10 }),
    legal_name: text(form, "legal_name", { max: 200 }),
    tax_classification: cls,
    tin_last4: tin,
    is_1099_eligible: form.get("is_1099_eligible") === "on",
    w9_received_at: isoDate(form, "w9_received_at"),
    notes: text(form, "notes", { max: 2000 }),
  };
}

export async function createVendor(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const { data, error } = await supabase.from("vendors")
      .insert({ workspace_id: workspace.id, ...vendorFields(form) }).select("id").single();
    if (error) throw error;
    revalidatePath("/app/vendors");
    redirect(`/app/vendors/${data.id}`);
  });
}

export async function updateVendor(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { error } = await supabase.from("vendors").update(vendorFields(form)).eq("id", id);
    if (error) throw error;
    revalidatePath(`/app/vendors/${id}`);
    revalidatePath("/app/vendors");
    return { ok: "Vendor saved." };
  });
}

/** Delete a vendor that was never paid; archive one with payment history. */
export async function removeVendor(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const [lines, bills] = await Promise.all([
      supabase.from("journal_lines").select("id", { count: "exact", head: true }).eq("vendor_id", id),
      supabase.from("bills").select("id", { count: "exact", head: true }).eq("vendor_id", id),
    ]);
    if (lines.error) throw lines.error;
    if (bills.error) throw bills.error;
    let ok: string;
    if (!lines.count && !bills.count) {
      const { error } = await supabase.from("vendors").delete().eq("id", id);
      if (error) throw error;
      ok = "Vendor deleted.";
    } else {
      const { error } = await supabase.from("vendors").update({ archived_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
      ok = "Vendor archived. Payments still count for 1099s.";
    }
    revalidatePath("/app/vendors");
    revalidatePath(`/app/vendors/${id}`);
    return { ok };
  });
}

export async function restoreVendor(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { error } = await supabase.from("vendors").update({ archived_at: null }).eq("id", id);
    if (error) throw error;
    revalidatePath("/app/vendors");
    revalidatePath(`/app/vendors/${id}`);
    return { ok: "Vendor restored." };
  });
}
