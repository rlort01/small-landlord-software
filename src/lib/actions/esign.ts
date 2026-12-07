"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth";
import { type ActionState, FormError, handle, requiredText, text, uuid } from "@/lib/forms";
import { money, shortDate } from "@/lib/format";
import { DEFAULT_LEASE_TEMPLATE, renderTemplate } from "@/lib/leases/template";
import { appUrl, sendEmail } from "@/lib/integrations/email";

type LeaseForDoc = {
  id: string; start_date: string; end_date: string | null; rent_cents: number; rent_due_day: number; deposit_cents: number;
  late_fee_type: string; late_fee_amount: number; late_fee_grace_days: number;
  units: { label: string; properties: { name: string; address_line1: string; address_line2: string | null; city: string; state: string; postal_code: string; entities: { name: string } } };
  lease_tenants: { tenants: { first_name: string; last_name: string; email: string | null } }[];
};

/** Creates a draft document for a lease from a saved template (or the built-in one). */
export async function createLeaseDocument(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const leaseId = uuid(form, "lease_id", { required: true })!;
    const templateId = uuid(form, "template_id");
    const { data } = await supabase.from("leases")
      .select(`id, start_date, end_date, rent_cents, rent_due_day, deposit_cents, late_fee_type, late_fee_amount, late_fee_grace_days,
               units(label, properties(name, address_line1, address_line2, city, state, postal_code, entities(name))),
               lease_tenants(tenants(first_name, last_name, email))`)
      .eq("id", leaseId).maybeSingle();
    if (!data) throw new FormError("Lease not found");
    const l = data as unknown as LeaseForDoc;
    let body = DEFAULT_LEASE_TEMPLATE;
    let title = "Residential lease agreement";
    if (templateId) {
      const { data: t } = await supabase.from("lease_templates").select("name, body").eq("id", templateId).maybeSingle();
      if (!t) throw new FormError("Template not found");
      body = t.body;
      title = t.name;
    }
    const p = l.units.properties;
    const fee = l.late_fee_type === "none" ? "$0" : l.late_fee_type === "flat" ? money(l.late_fee_amount) : `${l.late_fee_amount / 100}% of the monthly rent`;
    const rendered = renderTemplate(body, {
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
    });
    const { data: doc, error } = await supabase.from("lease_documents").insert({
      workspace_id: workspace.id, lease_id: leaseId, template_id: templateId, title: text(form, "title", { max: 200 }) ?? title, body: rendered,
    }).select("id").single();
    if (error) throw error;
    redirect(`/app/leases/${leaseId}/documents/${doc.id}`);
  });
}

export async function saveDraft(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { error } = await supabase.from("lease_documents").update({
      title: requiredText(form, "title", 200), body: requiredText(form, "body", 100_000),
    }).eq("id", id).eq("status", "draft");
    if (error) throw error;
    revalidatePath("/app/leases", "layout");
    return { ok: "Draft saved." };
  });
}

export async function sendForSignature(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { data: doc, error } = await supabase.from("lease_documents").update({ status: "sent" })
      .eq("id", id).eq("status", "draft").select("id, title, lease_id").maybeSingle();
    if (error) throw error;
    if (!doc) throw new FormError("Only a draft can be sent.");
    const { data: lts } = await supabase.from("lease_tenants").select("tenants(first_name, email, user_id)").eq("lease_id", doc.lease_id);
    let emailed = 0;
    for (const lt of (lts ?? []) as unknown as { tenants: { first_name: string; email: string | null; user_id: string | null } }[]) {
      if (!lt.tenants.email) continue;
      const ok = await sendEmail(lt.tenants.email, `Please sign: ${doc.title}`,
        `Hi ${lt.tenants.first_name},\n\n${workspace.name} sent you "${doc.title}" to review and sign.\n\nSign in to your resident portal to sign it:\n${appUrl()}/login?next=/portal/documents/${doc.id}\n`).catch(() => false);
      if (ok) emailed++;
    }
    revalidatePath("/app/leases", "layout");
    return { ok: emailed ? `Sent. ${emailed} tenant${emailed === 1 ? "" : "s"} emailed.` : "Sent. Tenants see it in their portal (email isn't set up yet)." };
  });
}

export async function voidDocument(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { error } = await supabase.from("lease_documents").update({ status: "void" }).eq("id", id).in("status", ["draft", "sent"]);
    if (error) throw error;
    revalidatePath("/app/leases", "layout");
    return { ok: "Voided." };
  });
}

export async function ownerSign(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const id = uuid(form, "document_id", { required: true })!;
    if (form.get("consent") !== "on") throw new FormError("Check the box to agree to sign electronically.");
    const h = await headers();
    const { error } = await supabase.from("lease_signatures").insert({
      workspace_id: workspace.id, document_id: id, signer_kind: "owner",
      signed_name: requiredText(form, "signed_name", 120), consent: true,
      user_agent: h.get("user-agent")?.slice(0, 300) ?? null,
      ip_address: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    });
    if (error) {
      if (/duplicate key/.test(error.message)) throw new FormError("You've already signed this document.");
      if (/not open for signature/.test(error.message)) throw new FormError("Send the document before signing it.");
      throw error;
    }
    revalidatePath("/app/leases", "layout");
    return { ok: "Signed." };
  });
}

// Templates ------------------------------------------------------------------
export async function saveTemplate(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const id = uuid(form, "id");
    const state = text(form, "state", { max: 2 })?.toUpperCase() ?? null;
    if (state && !/^[A-Z]{2}$/.test(state)) throw new FormError("State must be a two-letter code");
    const row = { name: requiredText(form, "name", 120), state, body: requiredText(form, "body", 100_000) };
    const { error } = id
      ? await supabase.from("lease_templates").update(row).eq("id", id)
      : await supabase.from("lease_templates").insert({ ...row, workspace_id: workspace.id });
    if (error) throw error;
    revalidatePath("/app/templates");
    if (!id) redirect("/app/templates");
    return { ok: "Template saved." };
  });
}

export async function archiveTemplate(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const { error } = await supabase.from("lease_templates").update({ archived_at: new Date().toISOString() }).eq("id", uuid(form, "id", { required: true })!);
    if (error) throw error;
    revalidatePath("/app/templates");
    return { ok: "Removed." };
  });
}
