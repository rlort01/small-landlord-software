import { requireWorkspace } from "@/lib/auth";

export interface AccountRow {
  gl_account_id: string;
  code: string;
  name: string;
  account_type: "asset" | "liability" | "equity" | "income" | "expense";
  system_key: string | null;
  balance_cents: number;
}

/**
 * Everything the accounting pages share: the chosen entity (from ?entity=,
 * defaulting to the first active one) and its accounts, properties and vendors.
 */
export async function accountingContext(entityParam?: string | string[]) {
  const { supabase, workspace } = await requireWorkspace();
  const { data: entities } = await supabase
    .from("entities").select("id, name").is("archived_at", null).order("name");
  const list = entities ?? [];
  const wanted = typeof entityParam === "string" ? entityParam : undefined;
  const entity = list.find((e) => e.id === wanted) ?? list[0] ?? null;
  if (!entity) return { supabase, workspace, entities: list, entity: null } as const;

  const [accounts, meta, properties, vendors] = await Promise.all([
    supabase.from("gl_account_balances")
      .select("gl_account_id, code, name, account_type, system_key, balance_cents")
      .eq("entity_id", entity.id).order("code").returns<AccountRow[]>(),
    supabase.from("gl_accounts").select("id, is_bank_account, schedule_e_line, archived_at").eq("entity_id", entity.id),
    supabase.from("properties").select("id, name").eq("entity_id", entity.id).is("archived_at", null).order("name"),
    supabase.from("vendors").select("id, name").is("archived_at", null).order("name"),
  ]);
  if (accounts.error) throw new Error(accounts.error.message);
  const metaById = new Map((meta.data ?? []).map((m) => [m.id as string, m]));
  const all = (accounts.data ?? []).map((a) => ({
    ...a,
    is_bank_account: Boolean(metaById.get(a.gl_account_id)?.is_bank_account),
    schedule_e_line: (metaById.get(a.gl_account_id)?.schedule_e_line ?? null) as number | null,
    archived: Boolean(metaById.get(a.gl_account_id)?.archived_at),
  }));
  return {
    supabase,
    workspace,
    entities: list,
    entity,
    accounts: all,
    banks: all.filter((a) => a.is_bank_account && !a.archived),
    expenseAccounts: all.filter((a) => a.account_type === "expense" && !a.archived),
    properties: properties.data ?? [],
    vendors: vendors.data ?? [],
  } as const;
}

export const withEntity = (path: string, entityId: string, extra: Record<string, string> = {}) =>
  `${path}?${new URLSearchParams({ entity: entityId, ...extra }).toString()}`;
