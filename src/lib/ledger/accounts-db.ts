import "server-only";
import { requireWorkspace } from "@/lib/auth";
import { FormError } from "@/lib/forms";

export type Supabase = Awaited<ReturnType<typeof requireWorkspace>>["supabase"];

/** Loads an account of the entity and checks it is the expected kind. */
export async function account(supabase: Supabase, entityId: string, id: string, kind: "bank" | "expense" | "income_or_expense") {
  const { data, error } = await supabase
    .from("gl_accounts")
    .select("id, account_type, is_bank_account, archived_at")
    .eq("id", id)
    .eq("entity_id", entityId)
    .maybeSingle();
  if (error) throw error;
  const ok =
    data && !data.archived_at &&
    (kind === "bank" ? data.is_bank_account
      : kind === "expense" ? data.account_type === "expense"
      : data.account_type === "income" || data.account_type === "expense");
  if (!ok) throw new FormError(kind === "bank" ? "Choose a bank or cash account" : "Choose an expense category");
  return data!.id as string;
}

