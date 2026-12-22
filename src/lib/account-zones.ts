import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_TIME_ZONE } from "./format";
import { readAll } from "./read-all";

/** Looks up an account's time zone by workspace id. For jobs that cover every account. */
export async function accountZones(db: SupabaseClient): Promise<(workspaceId: string) => string> {
  const rows = await readAll<{ id: string; time_zone: string }>((a, b) => db.from("workspaces").select("id, time_zone").order("id").range(a, b));
  const zones = new Map(rows.map((w) => [w.id, w.time_zone]));
  return (id) => zones.get(id) ?? DEFAULT_TIME_ZONE;
}
