"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth";
import { type ActionState, FormError, handle, requiredText, text, uuid } from "@/lib/forms";
import { categoryLabel, customFields, isTemplateCategory, MERGE_FIELDS, renderTemplate } from "@/lib/leases/template";
import { leaseMergeValues } from "@/lib/leases/merge";
import { appUrl, sendEmail } from "@/lib/integrations/email";
import { OWNER_DOCS_ACK_STATEMENT, OWNER_DOCS_ACK_VERSION } from "@/lib/legal";
import { hasOwnerDocsAck } from "@/lib/owner-docs-ack";
import { SkipUnavailable, draftText } from "@/lib/skip/run";

const NEED_ACK = "Accept the owner responsibility terms on the Templates page first.";

/** Records the owner's acceptance that their documents are their own responsibility. */
export async function acceptOwnerDocsTerms(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, user, workspace } = await requireWorkspace();
    if (form.get("accept") !== "on") throw new FormError("Check the box to accept.");
    if (await hasOwnerDocsAck(supabase, user.id)) return { ok: "Already accepted." };
    const h = await headers();
    const { error } = await supabase.from("legal_acknowledgments").insert({
      user_id: user.id, workspace_id: workspace.id, kind: "owner_documents",
      version: OWNER_DOCS_ACK_VERSION, statement: OWNER_DOCS_ACK_STATEMENT,
      user_agent: h.get("user-agent")?.slice(0, 300) ?? null,
      ip_address: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    });
    if (error && !/duplicate key/.test(error.message)) throw error;
    revalidatePath("/app/templates");
    revalidatePath("/app/forms");
    return { ok: "Accepted." };
  });
}

/**
 * Creates a draft document on a lease from one of the owner's own templates. Lease
 * details fill in; the template's other {{fields}} come from the form when given
 * (as f_<name>) and otherwise stay visible in the draft for the owner to fill.
 */
export async function createLeaseDocument(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, user, workspace } = await requireWorkspace();
    if (!(await hasOwnerDocsAck(supabase, user.id))) throw new FormError(NEED_ACK);
    const leaseId = uuid(form, "lease_id", { required: true })!;
    const templateId = uuid(form, "template_id");
    if (!templateId) throw new FormError("Choose one of your templates. Write one on the Templates page first.");
    const values: Record<string, string> | null = await leaseMergeValues(supabase, leaseId);
    if (!values) throw new FormError("Lease not found");
    const { data: t } = await supabase.from("lease_templates").select("name, body").eq("id", templateId).maybeSingle();
    if (!t) throw new FormError("Template not found");
    for (const name of customFields(t.body)) {
      const v = text(form, `f_${name}`, { max: 4000 });
      if (v) values[name] = v;
    }
    const rendered = renderTemplate(t.body, values);
    const { data: doc, error } = await supabase.from("lease_documents").insert({
      workspace_id: workspace.id, lease_id: leaseId, template_id: templateId, title: text(form, "title", { max: 200 }) ?? t.name, body: rendered,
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
    const { supabase, user, workspace } = await requireWorkspace();
    if (!(await hasOwnerDocsAck(supabase, user.id))) throw new FormError(NEED_ACK);
    const id = uuid(form, "id");
    const state = text(form, "state", { max: 2 })?.toUpperCase() ?? null;
    if (state && !/^[A-Z]{2}$/.test(state)) throw new FormError("State must be a two-letter code");
    const category = text(form, "category", { max: 20 }) ?? "other";
    if (!isTemplateCategory(category)) throw new FormError("Choose a type");
    const row = {
      name: requiredText(form, "name", 120), state, category,
      description: text(form, "description", { max: 300 }),
      body: requiredText(form, "body", 100_000),
      updated_at: new Date().toISOString(),
    };
    // Once Skip helped with a template, it stays marked as AI-assisted.
    const ai = form.get("ai_assisted") === "1";
    const { data: saved, error } = id
      ? await supabase.from("lease_templates").update(ai ? { ...row, ai_assisted: true } : row).eq("id", id).select("id").maybeSingle()
      : await supabase.from("lease_templates").insert({ ...row, ai_assisted: ai, workspace_id: workspace.id }).select("id").single();
    if (error) throw error;
    if (!saved) throw new FormError("Template not found");
    revalidatePath("/app/templates");
    revalidatePath("/app/forms");
    if (!id) redirect(`/app/templates?id=${saved.id}`);
    return { ok: "Template saved." };
  });
}

/** Skip drafts template text from the owner's instructions. The owner edits and owns the result. */
export async function draftTemplateWithSkip(_prev: ActionState, form: FormData): Promise<ActionState & { draft?: string }> {
  try {
    const { supabase, user } = await requireWorkspace();
    if (!(await hasOwnerDocsAck(supabase, user.id))) return { error: NEED_ACK };
    const instructions = text(form, "instructions", { required: true, max: 3000 })!;
    const category = text(form, "category", { max: 20 }) ?? "other";
    const state = text(form, "state", { max: 2 })?.toUpperCase() || null;
    const current = text(form, "current", { max: 30_000 });
    const limit = Math.max(0, Number(process.env.SKIP_DAILY_LIMIT ?? 40) || 0);
    const { data: quota } = await supabase.rpc("use_skip_question", { daily_limit: limit });
    if (Array.isArray(quota) && quota[0] && !quota[0].allowed) return { error: "You've reached today's Skip limit. Try again tomorrow." };
    const draft = await draftText(TEMPLATE_DRAFT_SYSTEM, [
      `Kind of document: ${isTemplateCategory(category) ? categoryLabel(category) : "Other"}`,
      `Property state: ${state ?? "not given"}`,
      `What the owner wants:\n${instructions}`,
      current ? `The owner's current text, to revise rather than replace:\n<<<\n${current}\n>>>` : "",
    ].filter(Boolean).join("\n\n"), 6000);
    if (!draft) return { error: "Skip couldn't write a draft right now. Try again in a minute." };
    return { ok: "Draft ready. Read every word and edit it before saving. You are responsible for it.", draft };
  } catch (e) {
    if (e instanceof SkipUnavailable) return { error: "Skip is still getting set up here. Write the template yourself for now." };
    if (e instanceof FormError) return { error: e.message };
    return { error: "Skip couldn't write a draft right now. Try again in a minute." };
  }
}

const TEMPLATE_DRAFT_SYSTEM = `You help an independent landlord write the text of their own reusable document template (a lease, renewal, addendum, termination or non-renewal letter, notice, rent letter, move-in or move-out letter, or similar). The landlord decides what the document says and is solely responsible for it; you are a writing aid, not a lawyer.

Write only the document text, ready to paste: plain text, no markdown, no commentary before or after it.

Use these placeholders exactly where the lease's details belong; they fill in automatically: ${MERGE_FIELDS.map((f) => `{{${f}}}`).join(", ")}.
For any other detail the landlord will supply each time (a date, an amount, a reason), use a short lowercase snake_case placeholder such as {{move_out_date}} or {{amount_due}}.

Where the law of the property's state or city usually sets a requirement (notice periods, deposit limits and deadlines, late fee limits, entry notice, required disclosures, delivery method), do not state a number or rule as settled. Put an inline marker the landlord must resolve, such as [CONFIRM: notice period required in this state] or [CONFIRM: required disclosures]. Never say or imply the document is compliant, enforceable, attorney-reviewed or legally sufficient.

Follow fair housing law: no terms that treat people differently by race, color, religion, sex, sexual orientation, gender identity, national origin, familial status, disability, age, or source of income, and nothing that discourages anyone from asserting their legal rights. If the landlord asks for such a term, leave it out and add [REMOVED: term that may violate fair housing law]. Don't draft self-help eviction steps (lockouts, utility shutoffs, removing belongings).

Do not add a legal disclaimer to the document text; the app shows the landlord its own.`;

export async function archiveTemplate(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const { error } = await supabase.from("lease_templates").update({ archived_at: new Date().toISOString() }).eq("id", uuid(form, "id", { required: true })!);
    if (error) throw error;
    revalidatePath("/app/templates");
    revalidatePath("/app/forms");
    return { ok: "Removed." };
  });
}
