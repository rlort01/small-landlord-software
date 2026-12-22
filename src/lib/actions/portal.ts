"use server";

import { headers } from "next/headers";
import { sendPaymentReceipt } from "@/lib/receipts";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireTenant, requireUser } from "@/lib/auth";
import { type ActionState, FormError, dollars, handle, requiredText, text, uuid } from "@/lib/forms";
import { CATEGORIES, PRIORITIES } from "@/lib/maintenance";
import { providerFor, providerStatus, totalCharged } from "@/lib/payments";
import { consentText } from "@/lib/autopay";
import { money } from "@/lib/format";
import { autopaySetup, rentCheckout } from "@/lib/integrations/stripe-connect";
import { createAdminClient } from "@/lib/supabase/admin";
import { appUrl } from "@/lib/integrations/email";
import { stripe } from "@/lib/integrations/stripe";

async function tenantOnLease(leaseId: string) {
  const ctx = await requireTenant();
  const lease = ctx.leases.find((l) => l.lease_id === leaseId);
  if (!lease) throw new FormError("That lease isn't on your account.");
  const { data: links } = await ctx.supabase.from("lease_tenants").select("tenant_id").eq("lease_id", leaseId);
  const mine = new Set(ctx.tenants.map((t) => t.id));
  const tenantId = (links ?? []).map((l) => l.tenant_id as string).find((id) => mine.has(id));
  if (!tenantId) throw new FormError("That lease isn't on your account.");
  return { ...ctx, lease, tenantId };
}

export async function createTenantRequest(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, lease, tenantId } = await tenantOnLease(uuid(form, "lease_id", { required: true })!);
    const category = text(form, "category") ?? "general";
    const priority = text(form, "priority") ?? "normal";
    if (!(category in CATEGORIES) || !(priority in PRIORITIES)) throw new FormError("Choose a valid option");
    const { data, error } = await supabase.from("maintenance_requests").insert({
      workspace_id: lease.workspace_id,
      lease_id: lease.lease_id,
      reported_by_tenant_id: tenantId,
      title: requiredText(form, "title", 120),
      description: text(form, "description", { max: 4000 }),
      category,
      priority,
      entry_permitted: form.get("entry_permitted") === "on",
      status: "new",
    }).select("id").single();
    if (error) throw error;
    revalidatePath("/portal/maintenance");
    redirect(`/portal/maintenance/${data.id}?new=1`);
  });
}

export async function addTenantPhotos(requestId: string, paths: string[]): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireUser();
    const { data: req } = await supabase.from("maintenance_requests").select("id, workspace_id").eq("id", requestId).maybeSingle();
    if (!req) throw new FormError("That request isn't on your account.");
    const prefix = `${req.workspace_id}/${requestId}/`;
    if (!paths.length || paths.length > 20 || paths.some((p) => !p.startsWith(prefix) || p.includes(".."))) {
      throw new FormError("Those photos could not be saved.");
    }
    const { error } = await supabase.from("maintenance_photos")
      .insert(paths.map((p) => ({ workspace_id: req.workspace_id, request_id: requestId, storage_path: p })));
    if (error) throw error;
    revalidatePath(`/portal/maintenance/${requestId}`);
    return { ok: `${paths.length} photo${paths.length === 1 ? "" : "s"} added.` };
  });
}

/**
 * Starts an online payment. Sandbox payments settle at once. With Stripe
 * Connect on, bank and card payments go through Stripe Checkout straight to the
 * owner's account; otherwise only cards go to (test) Stripe Checkout.
 */
export async function startPayment(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, lease, tenantId } = await tenantOnLease(uuid(form, "lease_id", { required: true })!);
    const method = text(form, "method") === "card" ? "card" : "ach";
    const amount = dollars(form, "amount", { required: true })!;
    if (amount > 5_000_000) throw new FormError("For payments over $50,000, contact your landlord.");
    const provider = providerFor(method, providerStatus());
    // With Connect on, rent is charged on the owner's own Stripe account; check it first.
    const owner = provider === "stripe" && providerStatus().connect ? await connectReady(tenantId, lease.lease_id) : null;
    const { fee, total } = totalCharged(amount, method, { achFeeToTenant: owner?.achFeeToTenant });
    const id = crypto.randomUUID();

    let providerRef: string | null = null;
    let checkoutUrl: string | null = null;
    const label = `${lease.property_name} ${lease.unit_label}`;
    if (owner) {
      const session = await rentCheckout({
        paymentId: id, method, accountId: owner.accountId, email: owner.tenantEmail, rentCents: amount, feeCents: fee, label,
        successUrl: `${appUrl()}/portal?paid=${method === "ach" ? "processing" : "pending"}`,
        cancelUrl: `${appUrl()}/portal/pay?lease=${lease.lease_id}`,
      });
      providerRef = session.id;
      checkoutUrl = session.url;
    } else if (provider === "stripe") {
      const session = await stripe<{ id: string; url: string }>("checkout/sessions", {
        mode: "payment",
        client_reference_id: id,
        "metadata[payment_id]": id,
        "payment_intent_data[metadata][payment_id]": id,
        "payment_method_types[0]": "card",
        "line_items[0][quantity]": 1,
        "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][unit_amount]": total,
        "line_items[0][price_data][product_data][name]": `Rent payment, ${label}`,
        "line_items[0][price_data][product_data][description]": fee ? `Includes card fee of $${(fee / 100).toFixed(2)}` : undefined,
        success_url: `${appUrl()}/portal?paid=pending`,
        cancel_url: `${appUrl()}/portal/pay?lease=${lease.lease_id}`,
      });
      providerRef = session.id;
      checkoutUrl = session.url;
    }

    const { error } = await supabase.from("payments").insert({
      id,
      workspace_id: lease.workspace_id,
      lease_id: lease.lease_id,
      tenant_id: tenantId,
      amount_cents: amount,
      fee_cents: fee,
      method,
      provider,
      provider_ref: providerRef,
      status: "pending",
    });
    if (error) throw error;

    if (checkoutUrl) redirect(checkoutUrl);
    const { error: settleError } = await supabase.rpc("settle_payment", { p_payment_id: id });
    if (settleError) throw settleError;
    await sendPaymentReceipt(supabase, id);
    revalidatePath("/portal");
    redirect("/portal?paid=1");
  });
}

/**
 * Turns on autopay for a lease. With Stripe Connect the tenant saves a bank
 * account or card on Stripe's page and the webhook activates it; in test mode
 * it's on right away. Only the server writes enrollments, after these checks.
 */
export async function startAutopay(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { user, lease, tenants, tenantId } = await tenantOnLease(uuid(form, "lease_id", { required: true })!);
    if (lease.status !== "active") throw new FormError("Autopay is only for a current lease.");
    const method = text(form, "method") === "card" ? "card" : "ach";
    const max = dollars(form, "max_amount", { required: true })!;
    if (max > 5_000_000) throw new FormError("The limit can be at most $50,000.");
    if (form.get("agree") !== "on") throw new FormError("Check the box to agree to automatic payments.");

    const db = createAdminClient();
    const { data: current, error: currentError } = await db.from("autopay_enrollments").select("tenant_id").eq("lease_id", lease.lease_id).eq("status", "active").maybeSingle();
    if (currentError) throw currentError;
    const mine = tenants.map((t) => t.id as string);
    if (current && !mine.includes(current.tenant_id)) throw new FormError("Someone else on this lease already has autopay on. They need to turn it off first.");

    const connect = providerStatus().connect;
    const owner = connect ? await connectReady(tenantId, lease.lease_id) : null;
    if (!owner && lease.payments_mode !== "sandbox") throw new FormError("Your landlord hasn't set up online rent payments yet.");
    const { total } = totalCharged(lease.rent_cents, method, { achFeeToTenant: owner?.achFeeToTenant });
    if (max < total) throw new FormError(`The limit has to cover at least one month's payment, ${money(total)}.`);

    const id = crypto.randomUUID();
    const consent = consentText({ owner: lease.owner_name, method, maxCents: max });
    const enrollment = {
      id, workspace_id: lease.workspace_id, lease_id: lease.lease_id, tenant_id: tenantId, method, max_cents: max, consent_text: consent,
    };
    if (owner) {
      const tenant = tenants.find((t) => t.id === tenantId)!;
      const back = `${appUrl()}/portal/pay?lease=${lease.lease_id}`;
      const session = await autopaySetup({
        enrollmentId: id, method, accountId: owner.accountId, email: owner.tenantEmail ?? user.email ?? null,
        name: `${tenant.first_name} ${tenant.last_name}`, consent, successUrl: `${back}&autopay=started`, cancelUrl: back,
      });
      const { error } = await db.from("autopay_enrollments").insert({ ...enrollment, provider: "stripe", status: "pending", stripe_account_id: owner.accountId });
      if (error) throw error;
      redirect(session.url);
    }
    await cancelAutopay(db, lease.lease_id, mine);
    const { error } = await db.from("autopay_enrollments").insert({ ...enrollment, provider: "sandbox", status: "active" });
    if (error) throw error;
    revalidatePath("/portal", "layout");
    return { ok: "Autopay is on. This is test mode, so payments are simulated." };
  });
}

export async function stopAutopay(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { lease, tenants } = await tenantOnLease(uuid(form, "id", { required: true })!);
    await cancelAutopay(createAdminClient(), lease.lease_id, tenants.map((t) => t.id));
    revalidatePath("/portal", "layout");
    return { ok: "Autopay is off." };
  });
}

/** Ends these tenants' autopay on a lease, including any they started and didn't finish. */
async function cancelAutopay(db: ReturnType<typeof createAdminClient>, leaseId: string, tenantIds: string[]) {
  const { error } = await db.from("autopay_enrollments").update({ status: "canceled", canceled_at: new Date().toISOString() })
    .eq("lease_id", leaseId).in("tenant_id", tenantIds).in("status", ["pending", "active"]);
  if (error) throw error;
}

/** Tenant e-signature on a lease document. */
export async function tenantSign(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, tenants } = await requireTenant();
    const documentId = uuid(form, "document_id", { required: true })!;
    if (form.get("consent") !== "on") throw new FormError("Check the box to agree to sign electronically.");
    const { data: doc } = await supabase.from("lease_documents").select("id, workspace_id, lease_id, status").eq("id", documentId).maybeSingle();
    if (!doc || doc.status !== "sent") throw new FormError("This document isn't open for signature.");
    const { data: links } = await supabase.from("lease_tenants").select("tenant_id").eq("lease_id", doc.lease_id);
    const mine = new Set(tenants.map((t) => t.id));
    const tenantId = (links ?? []).map((l) => l.tenant_id as string).find((id) => mine.has(id));
    if (!tenantId) throw new FormError("You're not a signer on this document.");
    const h = await headers();
    const { error } = await supabase.from("lease_signatures").insert({
      workspace_id: doc.workspace_id,
      document_id: doc.id,
      signer_kind: "tenant",
      tenant_id: tenantId,
      signed_name: requiredText(form, "signed_name", 120),
      consent: true,
      user_agent: h.get("user-agent")?.slice(0, 300) ?? null,
      ip_address: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    });
    if (error) {
      if (/duplicate key/.test(error.message)) throw new FormError("You've already signed this document.");
      throw error;
    }
    revalidatePath(`/portal/documents/${doc.id}`);
    return { ok: "Signed. The completed copy appears here once everyone has signed." };
  });
}

export async function markNotificationsRead(): Promise<void> {
  const { supabase, user } = await requireUser();
  await supabase.from("notifications").update({ read_at: new Date().toISOString() }).eq("user_id", user.id).is("read_at", null);
  revalidatePath("/portal/notifications");
  revalidatePath("/app/notifications");
  revalidatePath("/app", "layout");
}

/**
 * The owner's Stripe account rent is charged on, whether they pass the bank
 * fee to tenants, and the tenant's email for Stripe's receipt. Checked before
 * anything is recorded.
 */
async function connectReady(tenantId: string, leaseId: string) {
  const db = createAdminClient();
  const [{ data: tenant }, { data: lease }] = await Promise.all([
    db.from("tenants").select("email").eq("id", tenantId).single(),
    db.from("leases").select("units!inner(properties!inner(entities!inner(stripe_account_id, stripe_payouts_ready, ach_fee_to_tenant)))").eq("id", leaseId).single(),
  ]);
  const owner = (lease?.units as unknown as {
    properties: { entities: { stripe_account_id: string | null; stripe_payouts_ready: boolean; ach_fee_to_tenant: boolean } };
  } | undefined)?.properties.entities;
  if (!owner?.stripe_account_id || !owner.stripe_payouts_ready) {
    throw new FormError("Your landlord hasn't finished setting up online rent payments yet. Please ask them to finish setup.");
  }
  return { accountId: owner.stripe_account_id, achFeeToTenant: owner.ach_fee_to_tenant, tenantEmail: (tenant?.email as string | null) ?? null };
}
