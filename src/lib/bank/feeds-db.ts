import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LedgerCandidate } from "./import";

/**
 * Entries in the books that touch a bank account between two dates, netted per
 * entry (debit to the bank = money in), leaving out entries already matched to
 * a bank transaction. An undone entry and its reversal cancel out, so they're
 * left out too, unless the original did clear the bank: then the reversal is
 * something the bank shows as well, like a bounced check.
 */
export async function ledgerCandidates(supabase: SupabaseClient, glAccountId: string, from: string, to: string): Promise<LedgerCandidate[]> {
  const [lines, matched] = await Promise.all([
    supabase.from("ledger_lines")
      .select("journal_entry_id, entry_date, description, debit_cents, credit_cents, is_reversed, reverses_entry_id")
      .eq("gl_account_id", glAccountId).gte("entry_date", from).lte("entry_date", to).limit(5000),
    supabase.from("bank_transactions").select("journal_entry_id").eq("status", "matched").not("journal_entry_id", "is", null)
      .gte("posted_on", shift(from, -30)).lte("posted_on", shift(to, 30)).limit(10000),
  ]);
  if (lines.error) throw new Error(lines.error.message);
  const taken = new Set((matched.data ?? []).map((m) => m.journal_entry_id as string));
  const byEntry = new Map<string, LedgerCandidate>();
  for (const l of lines.data ?? []) {
    if (taken.has(l.journal_entry_id) || l.is_reversed) continue;
    if (l.reverses_entry_id && !taken.has(l.reverses_entry_id)) continue;
    const c = byEntry.get(l.journal_entry_id) ?? { journalEntryId: l.journal_entry_id, entryDate: l.entry_date, netCents: 0, description: l.description ?? "" };
    c.netCents += Number(l.debit_cents) - Number(l.credit_cents);
    byEntry.set(l.journal_entry_id, c);
  }
  return [...byEntry.values()].filter((c) => c.netCents !== 0);
}

export function shift(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Book balance of an account at the end of a date. */
export async function bookBalance(supabase: SupabaseClient, glAccountId: string, asOf: string): Promise<number> {
  let total = 0;
  for (let page = 0; page < 50; page++) {
    const { data, error } = await supabase.from("ledger_lines").select("debit_cents, credit_cents")
      .eq("gl_account_id", glAccountId).lte("entry_date", asOf).order("id").range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    for (const l of data ?? []) total += Number(l.debit_cents) - Number(l.credit_cents);
    if (!data || data.length < 1000) break;
  }
  return total;
}
