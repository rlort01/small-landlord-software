import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTransfer, paymentStatusFor, verifyMoovSignature } from "@/lib/integrations/moov";
import { sendPaymentReceipt } from "@/lib/receipts";

/**
 * Moov transfer events for ACH rent. The event only says which transfer
 * changed; the status is read back from Moov so a forged body can't settle
 * anything even if the secret leaked.
 */
export async function POST(request: NextRequest) {
  const secret = process.env.MOOV_WEBHOOK_SECRET;
  if (!secret || !verifyMoovSignature(request.headers, secret)) {
    return NextResponse.json({ error: "Bad signature" }, { status: 400 });
  }
  const event = (await request.json().catch(() => null)) as { type?: string; data?: { transferID?: string } } | null;
  if (!event?.type?.startsWith("transfer.") || !event.data?.transferID) return NextResponse.json({ ok: true });

  const db = createAdminClient();
  const { data: payment } = await db.from("payments").select("id, status")
    .eq("provider", "moov").eq("provider_ref", event.data.transferID).maybeSingle();
  if (!payment) return NextResponse.json({ ok: true }); // not a rent payment of ours

  const transfer = await getTransfer(event.data.transferID);
  const next = paymentStatusFor(transfer.status);
  if (next === payment.status) return NextResponse.json({ ok: true });

  if (next === "succeeded") {
    if (payment.status !== "succeeded") {
      const { error } = await db.rpc("settle_payment", { p_payment_id: payment.id, p_provider_ref: transfer.transferID });
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      await sendPaymentReceipt(db, payment.id);
    }
  } else if (next === "failed" || next === "returned" || next === "canceled") {
    if (!["failed", "returned", "canceled"].includes(payment.status)) {
      const { error } = await db.rpc("fail_payment", {
        p_payment_id: payment.id, p_reason: transfer.failureReason ?? `Bank transfer ${transfer.status}`, p_status: next,
      });
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }
  } else if (payment.status === "pending") {
    await db.from("payments").update({ status: "processing" }).eq("id", payment.id);
  }
  return NextResponse.json({ ok: true });
}
