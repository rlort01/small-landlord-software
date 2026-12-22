import { cronJob } from "@/lib/cron";
import { runAutopay } from "@/lib/jobs/autopay";
import { syncAllActiveLeases } from "@/lib/jobs/lease-charges";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/**
 * Daily job (see vercel.json): posts rent due and late fees for every active
 * lease, then runs autopay for rent that's due. Idempotent, so a retry or a
 * second run the same day posts and charges nothing new.
 */
export const GET = cronJob("post-charges", async () => {
  const db = createAdminClient();
  const leases = await syncAllActiveLeases(db);
  const autopay = await runAutopay(db);
  return {
    leases: leases.length,
    entriesPosted: leases.reduce((s, r) => s + r.posted, 0),
    lateFees: leases.filter((r) => r.lateFee).length,
    autopayCharged: autopay.filter((r) => r.outcome === "charged").length,
    errors: [
      ...leases.filter((r) => r.error).map((r) => `Lease ${r.leaseId}: ${r.error}`),
      ...autopay.filter((r) => r.error).map((r) => `Autopay for lease ${r.leaseId}: ${r.error}`),
    ],
  };
});
