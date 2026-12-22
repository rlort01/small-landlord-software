import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { todayIso } from "@/lib/format";
import { parseHistory, parseMode } from "@/lib/skip/history";
import { askSkip, SkipUnavailable } from "@/lib/skip/run";

/** Skip, the in-app assistant. Owners ask from /app, residents from /portal. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });

  const body = await request.json().catch(() => null) as { mode?: unknown; messages?: unknown } | null;
  const mode = parseMode(body?.mode);
  const history = parseHistory(body?.messages);
  if (!mode || !history) return NextResponse.json({ error: "Skip couldn't read that message." }, { status: 400 });

  // The mode must match what this person actually is.
  let firstName: string | null = null;
  let timeZone: string | undefined;
  if (mode === "owner") {
    const { data: workspace } = await supabase.from("workspaces").select("time_zone").order("created_at").limit(1).maybeSingle();
    if (!workspace) return NextResponse.json({ error: "Not available." }, { status: 403 });
    timeZone = workspace.time_zone;
  } else {
    await supabase.rpc("claim_tenant_access");
    const { data: tenants } = await supabase.from("tenants").select("first_name").eq("user_id", user.id).limit(1);
    if (!tenants?.length) return NextResponse.json({ error: "Not available." }, { status: 403 });
    firstName = tenants[0].first_name;
    const { data: leases } = await supabase.rpc("my_leases");
    timeZone = (leases as { time_zone: string }[] | null)?.[0]?.time_zone;
  }

  // Daily cap per person (SKIP_DAILY_LIMIT, default 40). If the counter isn't
  // available yet (database update not applied), let the question through.
  const limit = Math.max(0, Number(process.env.SKIP_DAILY_LIMIT ?? 40) || 0);
  const { data: quota, error: quotaError } = await supabase.rpc("use_skip_question", { daily_limit: limit });
  if (quotaError) console.warn("skip quota unavailable", quotaError.message);
  else if (Array.isArray(quota) && quota[0] && !quota[0].allowed) {
    return NextResponse.json(
      { error: `You've reached today's limit of ${limit} questions for Skip during the beta. It resets at midnight Eastern.` },
      { status: 429 },
    );
  }

  try {
    const reply = await askSkip({ mode, supabase, history, today: todayIso(timeZone), firstName });
    return NextResponse.json({ reply });
  } catch (e) {
    if (e instanceof SkipUnavailable) {
      return NextResponse.json({ error: "Skip is still getting set up here. Check back soon!" }, { status: 503 });
    }
    if (e instanceof Anthropic.RateLimitError) {
      return NextResponse.json({ error: "Skip is a little busy. Try again in a moment." }, { status: 429 });
    }
    console.error("skip failed", e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : e);
    return NextResponse.json({ error: "Skip tripped over something. Please try again." }, { status: 502 });
  }
}
