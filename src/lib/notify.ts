import type { SupabaseClient } from "@supabase/supabase-js";

export interface NewNotice {
  workspace_id: string;
  user_id: string;
  kind: string;
  title: string;
  body: string | null;
  link: string;
  /** One notification per person and key, however often it's sent. */
  dedupe_key: string;
}

/** Saves in-app notifications. The daily job emails them. */
export async function saveNotices(db: SupabaseClient, notices: NewNotice[]): Promise<void> {
  if (!notices.length) return;
  const { error } = await db.from("notifications").upsert(notices, { onConflict: "user_id,dedupe_key", ignoreDuplicates: true });
  if (error) throw new Error(error.message);
}

/** Tells every owner and admin of an account. */
export async function notifyOwners(db: SupabaseClient, notice: Omit<NewNotice, "user_id">): Promise<void> {
  const { data, error } = await db.from("workspace_members").select("user_id")
    .eq("workspace_id", notice.workspace_id).in("role", ["owner", "admin"]);
  if (error) throw new Error(error.message);
  await saveNotices(db, (data ?? []).map((m) => ({ ...notice, user_id: m.user_id })));
}
