"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireWorkspace, requireWriter } from "@/lib/auth";
import { type ActionState, FormError, handle, uuid } from "@/lib/forms";
import { appUrl } from "@/lib/integrations/email";
import { connectAccountReady, createOwnerAccount, dashboardLink, getAccount, onboardingLink } from "@/lib/integrations/stripe-connect";
import { providerStatus } from "@/lib/payments";
import { createAdminClient } from "@/lib/supabase/admin";

/*
 * Stripe account ids decide where rent is paid to, so the database lets only
 * the service role write them. Each action checks who is asking with the
 * user's own client first, then writes with the admin client.
 */

function requireConnect() {
  if (!providerStatus().connect) throw new FormError("Online rent payouts aren't switched on yet.");
}

/** Reading Stripe stays open to an owner whose plan has ended, so they can still handle refunds and disputes. */
async function ownerEntity(entityId: string, access: typeof requireWriter = requireWriter) {
  const { supabase, user, workspace } = await access();
  const { data: me } = await supabase.from("workspace_members").select("role").eq("workspace_id", workspace.id).eq("user_id", user.id).maybeSingle();
  if (me?.role !== "owner") throw new FormError("Only the account owner can set up where rent is paid out.");
  const { data: entity } = await supabase.from("entities").select("id, name, entity_type, stripe_account_id, stripe_payouts_ready")
    .eq("id", entityId).maybeSingle();
  if (!entity) throw new FormError("Choose an owner");
  return entity;
}

/** Opens Stripe's hosted setup: identity verification and the bank account rent is paid out to. */
export async function startPayoutSetup(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    requireConnect();
    const entity = await ownerEntity(uuid(form, "entity_id", { required: true })!);
    if (entity.stripe_payouts_ready) return { ok: "Payouts are already set up for this owner." };
    let accountId = entity.stripe_account_id as string | null;
    if (!accountId) {
      accountId = await createOwnerAccount({ entityId: entity.id, name: entity.name, isBusiness: entity.entity_type !== "individual" });
      const { error } = await createAdminClient().from("entities").update({ stripe_account_id: accountId }).eq("id", entity.id);
      if (error) throw error;
    }
    const back = `${appUrl()}/app/entities?payouts=${entity.id}`;
    redirect(await onboardingLink(accountId, back, back));
  });
}

/** Signs the owner in to their Stripe Express dashboard: payouts, refunds and dispute responses. */
export async function openStripeDashboard(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    requireConnect();
    const entity = await ownerEntity(uuid(form, "entity_id", { required: true })!, requireWorkspace);
    if (!entity.stripe_account_id) throw new FormError("Set up payouts first.");
    redirect(await dashboardLink(entity.stripe_account_id));
  });
}

/** Whether the owner pays Stripe's bank fee or passes it on to tenants at checkout. */
export async function setAchFeePayer(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const entity = await ownerEntity(uuid(form, "entity_id", { required: true })!);
    const toTenant = form.get("payer") === "tenant";
    const { supabase } = await requireWriter();
    const { error } = await supabase.from("entities").update({ ach_fee_to_tenant: toTenant }).eq("id", entity.id);
    if (error) throw error;
    revalidatePath("/app/entities");
    return { ok: toTenant ? "Tenants will see the bank fee added at checkout." : "This owner pays the bank fee." };
  });
}

/** Reads the owner's Stripe account and records whether rent can be paid into it. */
export async function checkPayoutSetup(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    requireConnect();
    const entity = await ownerEntity(uuid(form, "entity_id", { required: true })!, requireWorkspace);
    if (!entity.stripe_account_id) throw new FormError("Start payout setup first.");
    const account = await getAccount(entity.stripe_account_id);
    const ready = connectAccountReady(account);
    if (ready !== entity.stripe_payouts_ready) {
      const { error } = await createAdminClient().from("entities").update({ stripe_payouts_ready: ready }).eq("id", entity.id);
      if (error) throw error;
      revalidatePath("/app/entities");
    }
    if (ready) return { ok: "Payouts are set up. Tenants can now pay rent online, straight to this owner's bank." };
    return {
      error: account.details_submitted
        ? "Stripe is still reviewing this owner's details. This usually takes a few minutes; check again shortly."
        : "Stripe needs a few more details. Click Continue setup to finish.",
    };
  });
}
