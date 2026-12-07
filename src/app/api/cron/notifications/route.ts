import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildNotices } from "@/lib/jobs/notifications";
import { sendEmail, appUrl } from "@/lib/integrations/email";
import { todayIso } from "@/lib/format";

/** Daily: rent-due, late, lease-ending, deposit and insurance reminders, then emails anything new. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const db = createAdminClient();
  const notices = await buildNotices(db, todayIso());
  if (notices.length) {
    const { error } = await db.from("notifications").upsert(notices, { onConflict: "user_id,dedupe_key", ignoreDuplicates: true });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }

  let emailed = 0;
  if (process.env.RESEND_API_KEY && process.env.EMAIL_FROM) {
    const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
    const { data: pending } = await db.from("notifications").select("id, user_id, title, body, link").is("emailed_at", null).gte("created_at", since).limit(500);
    const emails = new Map<string, string | undefined>();
    for (const n of pending ?? []) {
      if (!emails.has(n.user_id)) emails.set(n.user_id, (await db.auth.admin.getUserById(n.user_id)).data.user?.email);
      const to = emails.get(n.user_id);
      if (!to) continue;
      if (await sendEmail(to, n.title, `${n.body ?? ""}\n\n${appUrl()}${n.link ?? ""}`.trim()).catch(() => false)) {
        await db.from("notifications").update({ emailed_at: new Date().toISOString() }).eq("id", n.id);
        emailed++;
      }
    }
  }
  return NextResponse.json({ created: notices.length, emailed });
}
