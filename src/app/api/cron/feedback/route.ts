import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { digestEmail, triagePending } from "@/lib/feedback-triage";
import { reviewOrder } from "@/lib/feedback";
import { sendEmail } from "@/lib/integrations/email";

export const maxDuration = 300;

/**
 * Daily, 8 AM Eastern: has Claude triage anything it missed, then emails FEEDBACK_TO
 * one digest of every item waiting for review (each item is included once).
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const db = createAdminClient();
  const triaged = await triagePending(db);

  const { data, error } = await db.from("feedback")
    .select("id, kind, priority, triage, message, created_at")
    .in("status", ["new", "triaged"]).is("alerted_at", null)
    .limit(200);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const items = reviewOrder(data ?? []);

  let emailed = false;
  const to = process.env.FEEDBACK_TO;
  if (to && items.length) {
    const { subject, body } = digestEmail(items);
    emailed = await sendEmail(to, subject, body).catch(() => false);
    if (emailed) {
      await db.from("feedback").update({ alerted_at: new Date().toISOString() }).in("id", items.map((i) => i.id));
    }
  }
  return NextResponse.json({ triaged, waiting: items.length, emailed });
}
