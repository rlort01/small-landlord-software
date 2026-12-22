import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * For uptime checks: 200 when the site can reach its database, 503 when it
 * can't. Says nothing else, because anyone can open it.
 */
export async function GET() {
  let ok = false;
  try {
    const { error } = await createAdminClient().from("state_rules").select("id").limit(1).abortSignal(AbortSignal.timeout(8000));
    if (error) console.error("health check failed:", error.message);
    ok = !error;
  } catch (e) {
    console.error("health check failed:", e instanceof Error ? e.message : e);
  }
  return NextResponse.json({ ok }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
