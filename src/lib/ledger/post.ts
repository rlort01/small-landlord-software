import type { SupabaseClient } from "@supabase/supabase-js";
import { type JournalEntryDraft, validateEntry } from "./posting";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Sends a validated entry to the database's post_journal_entry function. Returns the entry id. */
export async function postEntry(supabase: SupabaseClient, draft: JournalEntryDraft): Promise<string> {
  const entry = validateEntry(draft);
  const { data, error } = await supabase.rpc("post_journal_entry", {
    p_entity_id: entry.entityId,
    p_entry_date: entry.entryDate,
    p_source_type: entry.sourceType,
    p_lines: entry.lines.map((l) => ({
      // Owner-chosen accounts are passed by id; system accounts by key or code.
      ...(UUID.test(l.account) ? { gl_account_id: l.account } : { account: l.account }),
      debit_cents: l.debitCents ?? 0,
      credit_cents: l.creditCents ?? 0,
      property_id: l.propertyId ?? null,
      unit_id: l.unitId ?? null,
      lease_id: l.leaseId ?? null,
      tenant_id: l.tenantId ?? null,
      vendor_id: l.vendorId ?? null,
      memo: l.memo ?? null,
    })),
    p_memo: entry.memo ?? null,
    p_source_id: entry.sourceId ?? null,
    p_idempotency_key: entry.idempotencyKey ?? null,
  });
  if (error) throw new Error(`Posting failed: ${error.message}`);
  return data as string;
}

export async function reverseEntry(supabase: SupabaseClient, entryId: string, date: string, memo?: string) {
  const { data, error } = await supabase.rpc("reverse_journal_entry", {
    p_entry_id: entryId,
    p_entry_date: date,
    p_memo: memo ?? null,
  });
  if (error) throw new Error(`Reversal failed: ${error.message}`);
  return data as string;
}
