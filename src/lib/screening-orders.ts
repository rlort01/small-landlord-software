import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sandboxScreening } from "./screening";
import { placeTransunionOrder, transunionConfig } from "./integrations/transunion";

/**
 * After Stripe confirms the owner paid: records Motion PMG's charge, then
 * places the order with TransUnion (or produces a sandbox report when the
 * screening was ordered in sandbox). Runs with the service-role client.
 * Returns an error message, or null on success.
 */
export async function settleScreening(db: SupabaseClient, screeningId: string, paymentIntent: string, live: boolean): Promise<string | null> {
  const { data: r, error } = await db.rpc("settle_screening_payment", {
    p_screening_id: screeningId, p_payment_intent: paymentIntent, p_live: live,
  });
  if (error) return error.message;
  const row = r as { id: string; provider: string; provider_ref: string | null; applicant_name: string; application_id: string | null; workspace_id: string; product_key: string };
  if (row.provider_ref) return null; // already placed (webhook retry)

  if (row.provider === "sandbox") {
    const s = sandboxScreening(row.applicant_name);
    const { error: e } = await db.rpc("update_screening_result", {
      p_screening_id: row.id, p_provider_ref: `sandbox-${row.id}`, p_provider_status: "sandbox", p_status: "completed",
      p_credit_score: s.creditScore, p_recommendation: s.recommendation, p_summary: s.summary, p_invited: false,
    });
    return e?.message ?? null;
  }

  const cfg = transunionConfig();
  if (!cfg) return "TransUnion is not configured";
  const { data: a } = await db
    .from("rental_applications")
    .select("first_name, last_name, email, properties(name, address_line1, city, state, postal_code), units(market_rent_cents), application_links(rent_cents), workspaces(name)")
    .eq("id", row.application_id!)
    .single();
  if (!a) return "Application not found";
  const { data: owner } = await db
    .from("workspace_members").select("user_id").eq("workspace_id", row.workspace_id).eq("role", "owner").limit(1).single();
  const { data: user } = owner ? await db.auth.admin.getUserById(owner.user_id) : { data: null };
  const p = a.properties as unknown as { name: string; address_line1: string; city: string; state: string; postal_code: string };
  const rent = (a.application_links as unknown as { rent_cents: number | null } | null)?.rent_cents
    ?? (a.units as unknown as { market_rent_cents: number | null } | null)?.market_rent_cents ?? null;
  try {
    const placed = await placeTransunionOrder(cfg, {
      screeningId: row.id, workspaceId: row.workspace_id,
      ownerName: (a.workspaces as unknown as { name: string }).name, ownerEmail: user?.user?.email ?? "",
      property: { name: p.name, line1: p.address_line1, city: p.city, state: p.state, postalCode: p.postal_code, rentCents: rent },
      applicant: { firstName: a.first_name, lastName: a.last_name, email: a.email },
      productKey: row.product_key,
    });
    const { error: e } = await db.rpc("update_screening_result", {
      p_screening_id: row.id, p_provider_ref: placed.providerRef, p_provider_status: placed.providerStatus, p_status: "in_progress",
      p_credit_score: null, p_recommendation: null, p_summary: "TransUnion emailed the applicant to verify their identity. The report is released when they finish.", p_invited: true,
    });
    return e?.message ?? null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
