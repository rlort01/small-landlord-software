"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireTenant, requireWorkspace } from "@/lib/auth";
import { type ActionState, FormError, handle, uuid } from "@/lib/forms";
import { appUrl } from "@/lib/integrations/email";
import { createMoovProcessorToken, createPaymentLinkToken, exchangePublicToken } from "@/lib/integrations/plaid";
import { createOwnerInvite, createTenantAccount, getInvite, linkBankWithPlaid } from "@/lib/integrations/moov";
import { providerStatus } from "@/lib/payments";
import { createAdminClient } from "@/lib/supabase/admin";

/*
 * Moov ids decide where rent is pulled from and paid to, so the database lets
 * only the service role write them. Each action below checks who is asking
 * with the user's own client first, then writes the id with the admin client.
 */

function requireMoov() {
  if (!providerStatus().moov) throw new FormError("Bank payments aren't switched on yet.");
}

// ---------------------------------------------------------------------------
// Tenant: link the bank account rent is paid from
// ---------------------------------------------------------------------------

export async function tenantBankLinkToken(): Promise<{ token?: string; error?: string }> {
  try {
    requireMoov();
    const { user } = await requireTenant();
    return { token: await createPaymentLinkToken(user.id) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't start the bank connection." };
  }
}

export async function tenantFinishBankLink(publicToken: string, plaidAccountId: string, label: string): Promise<ActionState> {
  return handle(async () => {
    requireMoov();
    if (typeof publicToken !== "string" || typeof plaidAccountId !== "string" || !publicToken || !plaidAccountId) {
      throw new FormError("The bank connection didn't finish. Please try again.");
    }
    const { tenants } = await requireTenant();
    const db = createAdminClient();
    const { access_token } = await exchangePublicToken(publicToken);
    const bankLabel = String(label ?? "").slice(0, 60) || "Bank account";

    // A tenant renting from two owners has a record (and a Moov account) in each.
    for (const t of tenants) {
      const { data: row } = await db.from("tenants").select("moov_account_id").eq("id", t.id).single();
      let accountId = row?.moov_account_id as string | null;
      if (!accountId) {
        accountId = await createTenantAccount({ id: t.id, firstName: t.first_name, lastName: t.last_name, email: t.email });
        const { error } = await db.from("tenants").update({ moov_account_id: accountId }).eq("id", t.id);
        if (error) throw error;
      }
      const processorToken = await createMoovProcessorToken(access_token, plaidAccountId);
      const bank = await linkBankWithPlaid(accountId, processorToken);
      const shown = bank.lastFourAccountNumber ? `${bank.bankName ?? bankLabel} ••${bank.lastFourAccountNumber}` : bankLabel;
      const { error } = await db.from("tenants").update({ moov_bank_label: shown }).eq("id", t.id);
      if (error) throw error;
    }
    revalidatePath("/portal/pay");
    return { ok: "Bank account connected. You can pay rent from it now." };
  });
}

// ---------------------------------------------------------------------------
// Owner: where rent is paid out to (per LLC or individual owner)
// ---------------------------------------------------------------------------

async function ownerEntity(entityId: string) {
  const { supabase, user, workspace } = await requireWorkspace();
  const { data: me } = await supabase.from("workspace_members").select("role").eq("workspace_id", workspace.id).eq("user_id", user.id).maybeSingle();
  if (me?.role !== "owner") throw new FormError("Only the account owner can set up where rent is paid out.");
  const { data: entity } = await supabase.from("entities").select("id, name, entity_type, moov_account_id, moov_invite_code, moov_invite_link")
    .eq("id", entityId).maybeSingle();
  if (!entity) throw new FormError("Choose an owner");
  return entity;
}

/** Opens Moov's hosted setup: identity verification and the bank account rent lands in. */
export async function startPayoutSetup(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    requireMoov();
    const entity = await ownerEntity(uuid(form, "entity_id", { required: true })!);
    if (entity.moov_account_id) return { ok: "Payouts are already set up for this owner." };
    let link = entity.moov_invite_link as string | null;
    if (!link) {
      const invite = await createOwnerInvite({
        entityId: entity.id,
        name: entity.name,
        isBusiness: entity.entity_type !== "individual",
        returnURL: `${appUrl()}/app/entities?payouts=${entity.id}`,
        termsURL: `${appUrl()}/terms`,
      });
      const { error } = await createAdminClient().from("entities")
        .update({ moov_invite_code: invite.code, moov_invite_link: invite.link }).eq("id", entity.id);
      if (error) throw error;
      link = invite.link;
    }
    redirect(link);
  });
}

/** After the owner finishes Moov's setup, records the Moov account it created. */
export async function checkPayoutSetup(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    requireMoov();
    const entity = await ownerEntity(uuid(form, "entity_id", { required: true })!);
    if (entity.moov_account_id) return { ok: "Payouts are set up." };
    if (!entity.moov_invite_code) throw new FormError("Start payout setup first.");
    const invite = await getInvite(entity.moov_invite_code);
    if (!invite.redeemedAccountID) return { error: "Moov hasn't finished setup yet. Complete every step on Moov's page, then check again." };
    const { error } = await createAdminClient().from("entities").update({ moov_account_id: invite.redeemedAccountID }).eq("id", entity.id);
    if (error) throw error;
    revalidatePath("/app/entities");
    return { ok: "Payouts are set up. Tenants can now pay rent by bank for free." };
  });
}
