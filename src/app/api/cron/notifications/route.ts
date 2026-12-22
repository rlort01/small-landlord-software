import { cronJob } from "@/lib/cron";
import { deliverEmails } from "@/lib/jobs/deliver";
import { buildNotices } from "@/lib/jobs/notifications";
import { saveNotices } from "@/lib/notify";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/** Daily: rent-due, late, lease-ending, deposit and insurance reminders, then emails anything new. */
export const GET = cronJob("notifications", async () => {
  const db = createAdminClient();
  const notices = await buildNotices(db);
  await saveNotices(db, notices);
  const { sent, errors } = await deliverEmails(db);
  return { created: notices.length, emailed: sent, errors };
});
