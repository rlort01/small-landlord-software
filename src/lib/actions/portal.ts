"use server";

import { headers } from "next/headers";
import { sendPaymentReceipt } from "@/lib/receipts";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireTenant, requireUser } from "@/lib/auth";
import { type ActionState, FormError, dollars, handle, requiredText, text, uuid } from "@/lib/forms";
import { CATEGORIES, PRIORITIES } from "@/lib/maintenance";
import { providerFor, providerStatus, totalCharged } from "@/lib/payments";
import { bankMethod, createRentTransfer } from "@/lib/integrations/moov";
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

/** Starts an online payment. Sandbox payments settle at once; card payments go to Stripe Checkout. */
export async function startPayment(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, lease, tenantId } = await tenantOnLease(uuid(form, "lease_id", { required: true })!);
    const method = text(form, "method") === "card" ? "card" : "ach";
    const amount = dollars(form, "amount", { required: true })!;
    if (amount > 5_000_000) throw new FormError("For payments over $50,000, contact your landlord.");
    const provider = providerFor(method, providerStatus());
    const { fee, total } = totalCharged(amount, method);
    const id = crypto.randomUUID();

    let providerRef: string | null = null;
    let checkoutUrl: string | null = null;
    if (provider === "moov") await moovReady(tenantId, lease.lease_id); // fail before recording anything
    if (provider === "stripe") {
      const session = await stripe<{ id: string; url: string }>("checkout/sessions", {
        mode: "payment",
        client_reference_id: id,
        "metadata[payment_id]": id,
        "payment_intent_data[metadata][payment_id]": id,
        "payment_method_types[0]": "card",
        "line_items[0][quantity]": 1,
        "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][unit_amount]": total,
        "line_items[0][price_data][product_data][name]": `Rent payment, ${lease.property_name} ${lease.unit_label}`,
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
    if (provider === "moov") {
      await sendMoovTransfer(id, tenantId, lease.lease_id, amount, `Rent ${lease.property_name} ${lease.unit_label}`);
      revalidatePath("/portal");
      redirect("/portal?paid=processing");
    }
    const { error: settleError } = await supabase.rpc("settle_payment", { p_payment_id: id });
    if (settleError) throw settleError;
    await sendPaymentReceipt(supabase, id);
    revalidatePath("/portal");
    redirect("/portal?paid=1");
  });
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

/** The tenant's bank (debit) and the owner's bank (credit) for a Moov rent transfer. */
async function moovReady(tenantId: string, leaseId: string) {
  const db = createAdminClient();
  const [{ data: tenant }, { data: lease }] = await Promise.all([
    db.from("tenants").select("moov_account_id").eq("id", tenantId).single(),
    db.from("leases").select("units!inner(properties!inner(entities!inner(moov_account_id)))").eq("id", leaseId).single(),
  ]);
  const ownerAccount = (lease?.units as unknown as { properties: { entities: { moov_account_id: string | null } } } | undefined)
    ?.properties.entities.moov_account_id;
  if (!ownerAccount) throw new FormError("Your landlord hasn't finished setting up bank payments yet. Pay by card, or ask them to finish setup.");
  if (!tenant?.moov_account_id) throw new FormError("Connect your bank account first (the button above), then pay.");
  const [source, destination] = await Promise.all([
    bankMethod(tenant.moov_account_id, "ach-debit-collect"),
    bankMethod(ownerAccount, "ach-credit-standard"),
  ]);
  if (!source) throw new FormError("Your bank account isn't verified yet. Reconnect it and try again.");
  if (!destination) throw new FormError("Your landlord's payout bank isn't ready yet. Pay by card, or try again later.");
  return { source: source.paymentMethodID, destination: destination.paymentMethodID };
}

async function sendMoovTransfer(paymentId: string, tenantId: string, leaseId: string, amountCents: number, description: string) {
  const db = createAdminClient();
  try {
    const { source, destination } = await moovReady(tenantId, leaseId);
    const transfer = await createRentTransfer({ paymentId, amountCents, sourcePaymentMethodId: source, destinationPaymentMethodId: destination, description });
    const { error } = await db.from("payments").update({ provider_ref: transfer.transferID, status: "processing" }).eq("id", paymentId);
    if (error) throw error;
  } catch (e) {
    await db.rpc("fail_payment", { p_payment_id: paymentId, p_reason: e instanceof Error ? e.message.slice(0, 200) : "Transfer failed", p_status: "failed" });
    throw e instanceof FormError ? e : new FormError("The bank payment couldn't be started. Nothing was charged. Please try again.");
  }
}
