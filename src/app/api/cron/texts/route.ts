import { cronJob } from "@/lib/cron";
import { deliverTexts } from "@/lib/jobs/deliver";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/** Daily at 19:00 UTC, which is daytime in every US time zone: texts may only go out between 8 AM and 9 PM. */
export const GET = cronJob("texts", async () => {
  const { sent, errors } = await deliverTexts(createAdminClient());
  return { sent, errors };
});
