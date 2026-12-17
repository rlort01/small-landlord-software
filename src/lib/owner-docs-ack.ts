import "server-only";
import type { requireWorkspace } from "@/lib/auth";
import { OWNER_DOCS_ACK_VERSION } from "@/lib/legal";

type Supabase = Awaited<ReturnType<typeof requireWorkspace>>["supabase"];

/** Whether this person has accepted the current owner-documents acknowledgment. */
export async function hasOwnerDocsAck(supabase: Supabase, userId: string): Promise<boolean> {
  const { data, error } = await supabase.from("legal_acknowledgments").select("id")
    .eq("user_id", userId).eq("kind", "owner_documents").eq("version", OWNER_DOCS_ACK_VERSION).limit(1);
  if (error) throw new Error(error.message);
  return !!data?.length;
}
