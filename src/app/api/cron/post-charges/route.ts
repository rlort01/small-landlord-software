import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncAllActiveLeases } from "@/lib/jobs/lease-charges";
import { todayIso } from "@/lib/format";

/**
 * Daily job (see vercel.json): posts rent due and late fees for every active
 * lease. Idempotent, so a retry or a second run the same day posts nothing new.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const results = await syncAllActiveLeases(createAdminClient(), todayIso());
  const failed = results.filter((r) => r.error);
  for (const f of failed) console.error(`post-charges failed for lease ${f.leaseId}: ${f.error}`);
  return NextResponse.json(
    {
      leases: results.length,
      entriesPosted: results.reduce((s, r) => s + r.posted, 0),
      lateFees: results.filter((r) => r.lateFee).length,
      failed: failed.map((f) => f.leaseId),
    },
    { status: failed.length ? 207 : 200 },
  );
}
