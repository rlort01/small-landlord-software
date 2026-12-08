import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { placeDetails, suggest, suggestionsEnabled, verify } from "@/lib/address/lookup";
import { STATE_CODES } from "@/lib/address/states";

async function signedIn() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return Boolean(user);
}

/** GET ?q=…&s=token → suggestions; GET ?place=…&s=token → full address. */
export async function GET(request: Request) {
  if (!(await signedIn())) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const url = new URL(request.url);
  const session = (url.searchParams.get("s") ?? "").slice(0, 64) || crypto.randomUUID();
  const place = url.searchParams.get("place");
  if (place) return NextResponse.json({ address: await placeDetails(place, session) });
  const q = (url.searchParams.get("q") ?? "").slice(0, 200);
  if (!suggestionsEnabled()) return NextResponse.json({ enabled: false, suggestions: [] });
  return NextResponse.json({ enabled: true, suggestions: await suggest(q, session) });
}

/** POST {line1, line2?, city, state, postalCode} → verification result. */
export async function POST(request: Request) {
  if (!(await signedIn())) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const b = await request.json().catch(() => null) as Record<string, unknown> | null;
  const s = (k: string, max: number) => (typeof b?.[k] === "string" ? (b[k] as string).trim().slice(0, max) : "");
  const addr = { line1: s("line1", 200), line2: s("line2", 200) || undefined, city: s("city", 100), state: s("state", 2).toUpperCase(), postalCode: s("postalCode", 10) };
  if (!addr.line1 || !addr.city || !STATE_CODES.has(addr.state) || !/^\d{5}/.test(addr.postalCode)) {
    return NextResponse.json({ status: "incomplete" });
  }
  return NextResponse.json(await verify(addr));
}
