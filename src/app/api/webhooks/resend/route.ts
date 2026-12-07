import { NextResponse } from "next/server";
import { Resend } from "resend";

/**
 * Forwards mail sent to any @skippm.com address (e.g. hello@, or replies to app
 * emails) to the team inbox in FEEDBACK_TO. Resend calls this for email.received.
 * Needs RESEND_INBOUND_KEY (full-access key, to read received mail) and
 * RESEND_WEBHOOK_SECRET (whsec_..., from the webhook in Resend).
 */
export async function POST(request: Request) {
  const key = process.env.RESEND_INBOUND_KEY;
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  const to = process.env.FEEDBACK_TO;
  const from = process.env.EMAIL_FROM;
  if (!key || !secret || !to || !from) return NextResponse.json({ error: "not configured" }, { status: 503 });

  const id = request.headers.get("svix-id");
  const timestamp = request.headers.get("svix-timestamp");
  const signature = request.headers.get("svix-signature");
  if (!id || !timestamp || !signature) return NextResponse.json({ error: "missing signature" }, { status: 400 });

  const payload = await request.text();
  const resend = new Resend(key);
  let event;
  try {
    event = resend.webhooks.verify({ payload, headers: { id, timestamp, signature }, webhookSecret: secret });
  } catch {
    return NextResponse.json({ error: "bad signature" }, { status: 401 });
  }
  if (event.type !== "email.received") return NextResponse.json({ ignored: event.type });

  // Never forward our own forwards back to ourselves.
  if (event.data.to.includes(to)) return NextResponse.json({ ignored: "loop" });

  const { error } = await resend.emails.receiving.forward(
    { emailId: event.data.email_id, to, from },
    { idempotencyKey: `forward-${event.data.email_id}` },
  );
  if (error) {
    console.error("inbound forward failed", error.message);
    return NextResponse.json({ error: "forward failed" }, { status: 502 });
  }
  return NextResponse.json({ forwarded: true });
}
