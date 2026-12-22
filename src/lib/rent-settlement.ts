import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_FAILURES } from "@/lib/autopay";
import { money } from "@/lib/format";
import { notifyOwners, saveNotices } from "@/lib/notify";
import { sendPaymentReceipt } from "@/lib/receipts";

/** Settles a rent payment once and sends the receipt the first time. */
export async function settleRent(db: SupabaseClient, paymentId: string, ref: string | null): Promise<void> {
  const { data: before, error: readError } = await db.from("payments").select("status, lease_id, autopay_key").eq("id", paymentId).maybeSingle();
  if (readError) throw new Error(readError.message);
  const { error } = await db.rpc("settle_payment", { p_payment_id: paymentId, p_provider_ref: ref });
  if (error) throw new Error(error.message);
  if (before?.status === "succeeded") return;
  if (before?.autopay_key) {
    await db.from("autopay_enrollments").update({ failures: 0, last_error: null }).eq("lease_id", before.lease_id).eq("status", "active");
  }
  await sendPaymentReceipt(db, paymentId);
}

/** An autopay charge didn't go through: tell the tenant and the owner, and stop after repeated failures. */
export async function failAutopay(db: SupabaseClient, paymentId: string, reason: string): Promise<void> {
  const { data: p, error } = await db.from("payments")
    .select("status, workspace_id, lease_id, amount_cents, tenants(user_id), leases(units(label, properties(name)))").eq("id", paymentId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!p) return;
  const firstTime = !["failed", "returned", "canceled"].includes(p.status);
  if (firstTime) {
    const { error: failError } = await db.rpc("fail_payment", { p_payment_id: paymentId, p_reason: reason, p_status: p.status === "succeeded" ? "returned" : "failed" });
    if (failError) throw new Error(failError.message);
  }

  const { data: enrollment } = await db.from("autopay_enrollments").select("id, failures").eq("lease_id", p.lease_id).eq("status", "active").maybeSingle();
  let stopped = false;
  if (enrollment && firstTime) {
    const failures = enrollment.failures + 1;
    stopped = failures >= MAX_FAILURES;
    const { error: updateError } = await db.from("autopay_enrollments")
      .update({ failures, last_error: reason, ...(stopped ? { status: "canceled", canceled_at: new Date().toISOString() } : {}) }).eq("id", enrollment.id);
    if (updateError) throw new Error(updateError.message);
  }

  const unit = (p.leases as unknown as { units: { label: string; properties: { name: string } } }).units;
  const where = `${unit.properties.name} ${unit.label}`;
  const tenantUser = (p.tenants as unknown as { user_id: string | null } | null)?.user_id;
  const notice = { workspace_id: p.workspace_id, kind: "autopay_failed", dedupe_key: `autopay-failed:${paymentId}` };
  const off = " Autopay is now off because it failed more than once.";
  if (tenantUser) {
    await saveNotices(db, [{
      ...notice, user_id: tenantUser, title: `Your autopay of ${money(p.amount_cents)} didn't go through`,
      body: `For ${where}. Please pay in your portal to avoid a late fee.${stopped ? off : ""}`, link: "/portal/pay",
    }]);
  }
  await notifyOwners(db, {
    ...notice, title: `Autopay of ${money(p.amount_cents)} failed for ${where}`, body: `${reason}.${stopped ? off : ""}`.replace("..", "."), link: `/app/leases/${p.lease_id}`,
  });
}
