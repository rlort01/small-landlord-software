import { NextResponse } from "next/server";
import { Resend } from "resend";
import { createAdminClient } from "@/lib/supabase/admin";
import { slugFromLeadAddress } from "@/lib/syndication";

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

  // Renters writing to lead-<slug>@skippm.com (from Zillow or a shared ad) become listing leads.
  const slug = event.data.to.map(slugFromLeadAddress).find(Boolean);
  if (slug) return recordLead(resend, event.data.email_id, slug);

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

/** Turns an email to a listing's lead address into a lead the owner sees under Listings. */
async function recordLead(resend: Resend, emailId: string, slug: string) {
  const { data: mail, error } = await resend.emails.receiving.get(emailId);
  if (error || !mail) return NextResponse.json({ error: "couldn't read email" }, { status: 502 });
  // Zillow relays inquiries from its own address with the renter in Reply-To.
  const sender = mail.reply_to?.[0] ?? mail.from;
  const email = sender.match(/<([^>]+)>/)?.[1] ?? sender.trim();
  const name = sender.includes("<") ? sender.slice(0, sender.indexOf("<")).replace(/"/g, "").trim() : "";
  // Trying again can't fix an address we can't store, so bounces and junk mail stop here.
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200) return NextResponse.json({ ignored: "no usable sender" });
  const fromZillow = /zillow|trulia|hotpads/i.test(`${mail.from} ${mail.subject}`);
  const body = (mail.text ?? mail.html?.replace(/<[^>]+>/g, " ") ?? "").replace(/\s+\n/g, "\n").trim();
  const { error: dbError } = await createAdminClient().rpc("record_email_lead", {
    p_slug: slug, p_name: name, p_email: email, p_message: `${mail.subject}\n\n${body}`.slice(0, 2000),
    p_source: fromZillow ? "zillow" : "email",
  });
  if (dbError) {
    console.error("lead email failed", dbError.message);
    return NextResponse.json({ error: "lead not saved" }, { status: 500 });
  }
  return NextResponse.json({ lead: true });
}
