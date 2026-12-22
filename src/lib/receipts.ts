import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appUrl, sendEmail } from "@/lib/integrations/email";
import { money, shortDate } from "@/lib/format";
import { PRODUCT_NAME } from "@/lib/config";

export function receiptNumber(paymentId: string): string {
  return paymentId.replace(/-/g, "").slice(0, 10).toUpperCase();
}

/**
 * Emails a receipt for a succeeded payment to the tenant who made it. Never throws:
 * a receipt that can't be sent must not fail the payment. Returns whether it was sent.
 */
export async function sendPaymentReceipt(db: SupabaseClient, paymentId: string): Promise<boolean> {
  try {
    const { data: p } = await db.from("payments")
      .select("id, workspace_id, amount_cents, fee_cents, method, status, settled_at, created_at, tenants(first_name, email), leases(units(label, properties(name)))")
      .eq("id", paymentId).maybeSingle();
    if (!p || p.status !== "succeeded") return false;
    const t = p.tenants as unknown as { first_name: string; email: string | null } | null;
    if (!t?.email) return false;
    const u = (p.leases as unknown as { units: { label: string; properties: { name: string } } }).units;
    // A tenant's own session can't read the account; the receipt then uses the default zone.
    const { data: account } = await db.from("workspaces").select("time_zone").eq("id", p.workspace_id).maybeSingle();
    const date = shortDate(p.settled_at ?? p.created_at, account?.time_zone);
    const lines = [
      `Hi ${t.first_name},`, "",
      `Thanks! Your payment was received.`, "",
      `Receipt #: ${receiptNumber(p.id)}`,
      `Date: ${date}`,
      `For: ${u.properties.name} · ${u.label}`,
      `Amount applied to your balance: ${money(p.amount_cents)}`,
      ...(Number(p.fee_cents) ? [`${p.method === "ach" ? "Bank fee" : "Card fee"}: ${money(p.fee_cents)}`, `Total charged: ${money(Number(p.amount_cents) + Number(p.fee_cents))}`] : []),
      `Method: ${p.method === "ach" ? "Bank transfer (ACH)" : "Card"}`, "",
      `View or print this receipt: ${appUrl()}/portal/receipts/${p.id}`, "",
      PRODUCT_NAME,
    ];
    return await sendEmail(t.email, `Payment receipt: ${money(p.amount_cents)}`, lines.join("\n"));
  } catch {
    return false;
  }
}
