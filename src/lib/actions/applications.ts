"use server";

import { verifyCaptcha, clientIp } from "@/lib/captcha";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { requireWorkspace } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { type ActionState, FormError, dollars, handle, text, uuid } from "@/lib/forms";
import { CONSENT_VERSION, isDenialReason, parseApplicationForm, parseConsent } from "@/lib/applications";
import { buildNotice } from "@/lib/application-notice";
import { appUrl, sendEmail } from "@/lib/integrations/email";
import { stripe } from "@/lib/integrations/stripe";
import { transunionConfig } from "@/lib/integrations/transunion";
import { sandboxScreening } from "@/lib/screening";
import { PRODUCT_NAME } from "@/lib/config";

// ---------------------------------------------------------------------------
// Owner: application links
// ---------------------------------------------------------------------------
export async function createApplicationLink(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const unitId = uuid(form, "unit_id", { required: true })!;
    const { data: unit } = await supabase.from("units").select("id, property_id, market_rent_cents").eq("id", unitId).is("archived_at", null).maybeSingle();
    if (!unit) throw new FormError("Choose a unit");
    const { error } = await supabase.from("application_links").insert({
      workspace_id: workspace.id, property_id: unit.property_id, unit_id: unit.id,
      rent_cents: dollars(form, "rent") ?? unit.market_rent_cents, title: text(form, "title", { max: 120 }),
    });
    if (error) throw error;
    revalidatePath("/app/applications");
    return { ok: "Application link created. Copy it and share it in your listing." };
  });
}

export async function setApplicationLinkOpen(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const open = form.get("open") === "true";
    const { error } = await supabase.from("application_links")
      .update({ is_open: open, closed_at: open ? null : new Date().toISOString() }).eq("id", id);
    if (error) throw error;
    revalidatePath("/app/applications");
    return { ok: open ? "Link reopened." : "Link closed. It no longer accepts applications." };
  });
}

// ---------------------------------------------------------------------------
// Applicant (public, not signed in)
// ---------------------------------------------------------------------------
export async function submitApplication(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    if (text(form, "company_website")) return { ok: "Thanks!" }; // honeypot: bots fill every field
    const token = text(form, "token", { required: true, max: 64 })!;
    const app = parseApplicationForm(form);
    const consent = parseConsent(form, app.first_name, app.last_name);
    const h = await headers();
    await verifyCaptcha(form, clientIp(h));
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("submit_rental_application", {
      p_token: token,
      p_app: app,
      p_consent: {
        agreed: true, name: consent.name, version: CONSENT_VERSION,
        ip: (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || null,
        user_agent: h.get("user-agent"),
      },
    });
    if (error) throw new FormError(error.message.includes("closed") ? "This application link is closed. Contact the owner." : error.message);
    const row = (data as { application_id: string; access_key: string }[])[0];
    const statusUrl = `/apply/status/${row.application_id}?k=${row.access_key}`;
    await sendEmail(app.email, "We received your rental application",
      `Hi ${app.first_name},\n\nYour rental application was submitted. You can upload documents and check its status here:\n${appUrl()}${statusUrl}\n\nKeep this link private.\n\n${PRODUCT_NAME}`).catch(() => false);
    redirect(statusUrl);
  });
}

// ---------------------------------------------------------------------------
// Owner: decisions
// ---------------------------------------------------------------------------
async function loadApp(id: string) {
  const ctx = await requireWorkspace();
  const { data: a } = await ctx.supabase
    .from("rental_applications")
    .select("id, status, first_name, last_name, email, access_key, used_consumer_report, conditions, denial_reasons, score_key_factors, unit_id, property_id, properties(name, address_line1, city, state), units(label)")
    .eq("id", id).maybeSingle();
  if (!a) throw new FormError("Application not found");
  return { ...ctx, a };
}

function statusLink(a: { id: string; access_key: string }) {
  return `${appUrl()}/apply/status/${a.id}?k=${a.access_key}`;
}

export async function requestApplicationInfo(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace, a } = await loadApp(uuid(form, "id", { required: true })!);
    const message = text(form, "message", { required: true, max: 2000 })!;
    if (!["submitted", "info_requested"].includes(a.status)) throw new FormError("This application already has a decision");
    const { error } = await supabase.from("rental_applications").update({ status: "info_requested", info_request: message }).eq("id", a.id);
    if (error) throw error;
    const sent = await sendEmail(a.email, `${workspace.name} needs more information for your application`,
      `Hi ${a.first_name},\n\n${message}\n\nUpload documents here:\n${statusLink(a)}\n\n${workspace.name}`).catch(() => false);
    revalidatePath(`/app/applications/${a.id}`);
    return { ok: sent ? "Request sent to the applicant." : `Saved. Email isn't set up yet, so send the applicant this link: ${statusLink(a)}` };
  });
}

export async function approveApplication(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace, a } = await loadApp(uuid(form, "id", { required: true })!);
    if (!["submitted", "info_requested"].includes(a.status)) throw new FormError("This application already has a decision");
    const conditions = text(form, "conditions", { max: 1000 });
    const { error } = await supabase.from("rental_applications").update({
      status: "approved", conditions, decision_note: text(form, "note", { max: 2000 }),
      score_key_factors: text(form, "score_key_factors", { max: 1000 }),
    }).eq("id", a.id);
    if (error) throw error;
    await sendEmail(a.email, "Your rental application was approved",
      `Hi ${a.first_name},\n\nGood news: ${workspace.name} approved your application${conditions ? ` with these conditions: ${conditions}` : ""}. They will contact you about next steps.\n\n${workspace.name}`).catch(() => false);
    revalidatePath(`/app/applications/${a.id}`);
    revalidatePath("/app/applications");
    return { ok: conditions ? "Approved with conditions. If the conditions came from the screening report, send the adverse action notice below." : "Approved." };
  });
}

export async function denyApplication(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, a } = await loadApp(uuid(form, "id", { required: true })!);
    if (!["submitted", "info_requested"].includes(a.status)) throw new FormError("This application already has a decision");
    const reasons = form.getAll("reasons").map(String).filter(isDenialReason);
    if (!reasons.length) throw new FormError("Pick at least one reason. Use the same criteria for every applicant.");
    const { error } = await supabase.from("rental_applications").update({
      status: "denied", denial_reasons: reasons, decision_note: text(form, "note", { max: 2000 }),
      score_key_factors: text(form, "score_key_factors", { max: 1000 }),
    }).eq("id", a.id);
    if (error) throw error;
    revalidatePath(`/app/applications/${a.id}`);
    revalidatePath("/app/applications");
    return { ok: "Denied. Send the applicant the notice below." };
  });
}

export async function sendAdverseNotice(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const id = uuid(form, "id", { required: true })!;
    const { supabase, workspace } = await requireWorkspace();
    const notice = await buildNotice(id);
    const sent = await sendEmail(notice.email, `Notice about your rental application from ${workspace.name}`, notice.text).catch(() => false);
    if (!sent) throw new FormError("Email isn't set up yet. Print the notice and mail or hand it to the applicant, then mark it sent.");
    await supabase.from("rental_applications").update({ adverse_notice_sent_at: new Date().toISOString() }).eq("id", id);
    revalidatePath(`/app/applications/${id}`);
    return { ok: "Notice emailed to the applicant." };
  });
}

export async function markNoticeDelivered(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const id = uuid(form, "id", { required: true })!;
    const { supabase } = await requireWorkspace();
    const { error } = await supabase.from("rental_applications").update({ adverse_notice_sent_at: new Date().toISOString() }).eq("id", id);
    if (error) throw error;
    revalidatePath(`/app/applications/${id}`);
    return { ok: "Marked as delivered." };
  });
}

// ---------------------------------------------------------------------------
// Owner: approved application -> tenant -> lease
// ---------------------------------------------------------------------------
export async function convertApplication(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { data: a } = await supabase.from("rental_applications").select("*").eq("id", id).maybeSingle();
    if (!a) throw new FormError("Application not found");
    if (a.status !== "approved") throw new FormError("Approve the application first");

    let tenantId = a.tenant_id as string | null;
    if (!tenantId) {
      const d = (a.details ?? {}) as { employment?: Record<string, string>; pets?: Record<string, string>[]; vehicles?: Record<string, string>[]; references?: Record<string, string>[] };
      const emp = d.employment ?? {};
      const startDate = /^\d{4}-\d{2}-\d{2}$/.test(emp.start_date ?? "") ? emp.start_date : null;
      const { data: t, error } = await supabase.from("tenants").insert({
        workspace_id: workspace.id, first_name: a.first_name, last_name: a.last_name, email: a.email, phone: a.phone,
        date_of_birth: a.date_of_birth, id_type: a.ssn_last4 ? "ssn" : null, id_last4: a.ssn_last4,
        employer: emp.employer ?? null, job_title: emp.job_title ?? null, employer_phone: emp.supervisor_phone ?? null,
        employment_start: startDate, monthly_income_cents: a.monthly_income_cents,
        notes: `Created from rental application submitted ${String(a.submitted_at).slice(0, 10)}.`,
      }).select("id").single();
      if (error) throw error;
      tenantId = t.id as string;
      const pets = (d.pets ?? []).map((p) => ({
        workspace_id: workspace.id, tenant_id: tenantId, name: p.name ?? null, kind: p.kind ?? "other", breed: p.breed ?? null,
        weight_lbs: Number(p.weight_lbs) > 0 ? Number(p.weight_lbs) : null, is_assistance_animal: p.assistance_animal === "yes",
      }));
      const year = (v?: string) => (Number(v) >= 1900 && Number(v) <= 2100 ? Number(v) : null);
      const vehicles = (d.vehicles ?? []).map((v) => ({
        workspace_id: workspace.id, tenant_id: tenantId, make: v.make ?? null, model: v.model ?? null, year: year(v.year),
        color: v.color ?? null, plate: v.plate ?? null, plate_state: /^[A-Za-z]{2}$/.test(v.plate_state ?? "") ? v.plate_state.toUpperCase() : null,
      }));
      if (pets.length) await supabase.from("tenant_pets").insert(pets);
      if (vehicles.length) await supabase.from("tenant_vehicles").insert(vehicles);
      await supabase.from("rental_applications").update({ tenant_id: tenantId }).eq("id", id);
    }
    revalidatePath("/app/tenants");
    const qs = new URLSearchParams({ tenant: tenantId!, application: id });
    if (a.unit_id) qs.set("unit", a.unit_id);
    if (a.desired_move_in) qs.set("start", a.desired_move_in);
    redirect(`/app/leases/new?${qs}`);
  });
}

// ---------------------------------------------------------------------------
// Owner: paid screening
// ---------------------------------------------------------------------------
export async function orderScreening(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, user } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const product = text(form, "product", { required: true, max: 20 })!;
    if (form.get("permissible_purpose") !== "on") {
      throw new FormError("Confirm you're ordering this report to evaluate this applicant's rental application.");
    }
    const stripeOn = !!process.env.STRIPE_SECRET_KEY;
    const provider = transunionConfig() && stripeOn ? "transunion" : "sandbox";
    const { data, error } = await supabase.rpc("order_screening", { p_application_id: id, p_product: product, p_provider: provider });
    if (error) throw error;
    const order = (data as { screening_id: string; price_cents: number; product_name: string }[])[0];

    if (!stripeOn) {
      const { data: a } = await supabase.from("rental_applications").select("first_name, last_name").eq("id", id).single();
      const s = sandboxScreening(`${a!.first_name} ${a!.last_name}`);
      const { error: e } = await supabase.rpc("sandbox_complete_screening", {
        p_screening_id: order.screening_id, p_credit_score: s.creditScore, p_recommendation: s.recommendation,
        p_summary: s.summary.replace(/^SAMPLE DATA \(sandbox, not a real report\)\. /, ""),
      });
      if (e) throw e;
      revalidatePath(`/app/applications/${id}`);
      return { ok: `Test mode: no card was charged. A sample ${order.product_name} report is ready. Live price: $${(order.price_cents / 100).toFixed(2)}.` };
    }

    const session = await stripe<{ id: string; url: string }>("checkout/sessions", {
      mode: "payment",
      customer_email: user.email,
      client_reference_id: order.screening_id,
      "metadata[screening_id]": order.screening_id,
      "payment_intent_data[metadata][screening_id]": order.screening_id,
      "line_items[0][quantity]": 1,
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][unit_amount]": order.price_cents,
      "line_items[0][price_data][product_data][name]": `Tenant screening: ${order.product_name}`,
      success_url: `${appUrl()}/app/applications/${id}?screening=paid`,
      cancel_url: `${appUrl()}/app/applications/${id}`,
    });
    const { error: me } = await supabase.rpc("mark_screening_checkout", { p_screening_id: order.screening_id, p_checkout_id: session.id });
    if (me) throw me;
    redirect(session.url);
  });
}

export async function cancelScreening(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const sid = uuid(form, "screening_id", { required: true })!;
    const { error } = await supabase.rpc("cancel_unpaid_screening", { p_screening_id: sid });
    if (error) throw error;
    revalidatePath("/app/applications", "layout");
    return { ok: "Canceled." };
  });
}
