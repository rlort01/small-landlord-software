"use server";

import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth";
import { type ActionState, FormError, dollars, handle, isoDate, requiredText, text, uuid } from "@/lib/forms";
import { ImportError, importBankFile, matchCandidates } from "@/lib/bank/import";
import { bookBalance, ledgerCandidates, shift } from "@/lib/bank/feeds-db";
import { createLinkToken, exchangePublicToken, getAccounts, openToken, plaidEnabled, sealToken, syncTransactions } from "@/lib/integrations/plaid";
import { postEntry, reverseEntry } from "@/lib/ledger/post";
import type { SourceType } from "@/lib/ledger/posting";
import { todayIso } from "@/lib/format";

type Supabase = Awaited<ReturnType<typeof requireWorkspace>>["supabase"];
const MAX_FILE = 4 * 1024 * 1024;

function done() {
  revalidatePath("/app/accounting", "layout");
}

async function feed(supabase: Supabase, id: string) {
  const { data } = await supabase.from("bank_feeds").select("id, entity_id, gl_account_id, workspace_id, name").eq("id", id).maybeSingle();
  if (!data) throw new FormError("Bank feed not found");
  return data;
}

async function txn(supabase: Supabase, id: string) {
  const { data } = await supabase.from("bank_transactions")
    .select("id, feed_id, entity_id, posted_on, amount_cents, description, status, journal_entry_id").eq("id", id).maybeSingle();
  if (!data) throw new FormError("Transaction not found");
  return data;
}

async function nextBankCode(supabase: Supabase, entityId: string) {
  const { data } = await supabase.from("gl_accounts").select("code").eq("entity_id", entityId).gte("code", "1020").lte("code", "1099");
  const used = new Set((data ?? []).map((a) => Number(a.code)));
  for (let c = 1020; c <= 1099; c += 10) if (!used.has(c)) return String(c);
  for (let c = 1020; c <= 1099; c++) if (!used.has(c)) return String(c);
  throw new FormError("No room for another bank account in the chart of accounts");
}

/** Links a bank account in the books to a feed (file imports). Creates the account if asked. */
export async function createBankFeed(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const entityId = uuid(form, "entity_id", { required: true })!;
    const choice = requiredText(form, "gl_account_id", 40);
    const mask = text(form, "mask", { max: 4 });
    if (mask && !/^\d{2,4}$/.test(mask)) throw new FormError("Last 4 digits only");
    let glId = choice;
    let name = text(form, "name", { max: 80 });
    if (choice === "new") {
      if (!name) throw new FormError("Name the new bank account");
      const { data, error } = await supabase.from("gl_accounts").insert({
        workspace_id: workspace.id, entity_id: entityId, code: await nextBankCode(supabase, entityId), name, account_type: "asset", is_bank_account: true,
      }).select("id").single();
      if (error) throw error;
      glId = data.id;
    } else {
      const { data: acct } = await supabase.from("gl_accounts").select("id, name, is_bank_account").eq("id", choice).eq("entity_id", entityId).maybeSingle();
      if (!acct?.is_bank_account) throw new FormError("Choose a bank account");
      name ??= acct.name as string;
    }
    const { error } = await supabase.from("bank_feeds").insert({
      workspace_id: workspace.id, entity_id: entityId, gl_account_id: glId, name: name!, mask, institution_name: text(form, "institution_name", { max: 80 }),
    });
    if (error) {
      if (/bank_feeds_gl_account_id_key|duplicate key/.test(error.message)) throw new FormError("That account already has a feed");
      throw error;
    }
    done();
    return { ok: "Bank account added. Import a statement file next." };
  });
}

async function insertTxns(supabase: Supabase, f: { id: string; workspace_id: string; entity_id: string }, rows: { postedOn: string; amountCents: number; description: string; externalId: string }[]) {
  let added = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((r) => ({
      workspace_id: f.workspace_id, entity_id: f.entity_id, feed_id: f.id,
      posted_on: r.postedOn, amount_cents: r.amountCents, description: r.description, external_id: r.externalId,
    }));
    const { data, error } = await supabase.from("bank_transactions")
      .upsert(chunk, { onConflict: "feed_id,external_id", ignoreDuplicates: true }).select("id");
    if (error) throw error;
    added += data?.length ?? 0;
  }
  return added;
}

/** Imports a CSV, OFX or QFX file downloaded from the bank. Re-importing the same file adds nothing twice. */
export async function importBankStatement(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const f = await feed(supabase, uuid(form, "feed_id", { required: true })!);
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) throw new FormError("Choose a file from your bank");
    if (file.size > MAX_FILE) throw new FormError("That file is over 4 MB. Download a shorter date range.");
    let rows;
    try {
      rows = importBankFile(file.name, await file.text());
    } catch (e) {
      if (e instanceof ImportError) throw new FormError(e.message);
      throw e;
    }
    const added = await insertTxns(supabase, f, rows);
    await supabase.from("bank_feeds").update({ last_synced_at: new Date().toISOString() }).eq("id", f.id);
    done();
    const skipped = rows.length - added;
    return { ok: `Imported ${added} new transaction${added === 1 ? "" : "s"}${skipped ? ` (${skipped} already here)` : ""}.` };
  });
}

/** Marks a bank transaction as the same money as an entry already in the books. */
export async function matchBankTransaction(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, user } = await requireWorkspace();
    const t = await txn(supabase, uuid(form, "id", { required: true })!);
    const entryId = uuid(form, "journal_entry_id", { required: true })!;
    const f = await feed(supabase, t.feed_id);
    const ok = matchCandidates({ postedOn: t.posted_on, amountCents: Number(t.amount_cents) },
      await ledgerCandidates(supabase, f.gl_account_id, shift(t.posted_on, -30), shift(t.posted_on, 30)), 30)
      .some((c) => c.journalEntryId === entryId);
    if (!ok) throw new FormError("That entry doesn't match this amount on this account");
    const { error } = await supabase.from("bank_transactions").update({
      status: "matched", journal_entry_id: entryId, matched_at: new Date().toISOString(), matched_by: user.id,
    }).eq("id", t.id).eq("status", "unmatched");
    if (error) throw error;
    done();
    return { ok: "Matched." };
  });
}

/** Matches every unmatched transaction that has exactly one candidate within 3 days. */
export async function matchAllSuggested(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, user } = await requireWorkspace();
    const f = await feed(supabase, uuid(form, "feed_id", { required: true })!);
    const { data: open } = await supabase.from("bank_transactions").select("id, posted_on, amount_cents")
      .eq("feed_id", f.id).eq("status", "unmatched").order("posted_on").limit(1000);
    if (!open?.length) return { ok: "Nothing to match." };
    const cands = await ledgerCandidates(supabase, f.gl_account_id, shift(open[0].posted_on, -5), shift(open[open.length - 1].posted_on, 5));
    const used = new Set<string>();
    let n = 0;
    for (const t of open) {
      const hits = matchCandidates({ postedOn: t.posted_on, amountCents: Number(t.amount_cents) }, cands, 3).filter((c) => !used.has(c.journalEntryId));
      if (hits.length !== 1) continue;
      used.add(hits[0].journalEntryId);
      const { error } = await supabase.from("bank_transactions").update({
        status: "matched", journal_entry_id: hits[0].journalEntryId, matched_at: new Date().toISOString(), matched_by: user.id,
      }).eq("id", t.id).eq("status", "unmatched");
      if (!error) n++;
    }
    done();
    return { ok: n ? `Matched ${n} transaction${n === 1 ? "" : "s"}.` : "No exact single matches found. Review the rest one by one." };
  });
}

/** Records a bank transaction that isn't in the books yet, against the chosen category. */
export async function categorizeBankTransaction(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, user } = await requireWorkspace();
    const t = await txn(supabase, uuid(form, "id", { required: true })!);
    if (t.status !== "unmatched") throw new FormError("This transaction is already handled");
    const f = await feed(supabase, t.feed_id);
    const accountId = uuid(form, "account_id", { required: true })!;
    const { data: acct } = await supabase.from("gl_accounts").select("id, account_type, is_bank_account, archived_at, name")
      .eq("id", accountId).eq("entity_id", f.entity_id).maybeSingle();
    if (!acct || acct.archived_at || acct.id === f.gl_account_id) throw new FormError("Choose a category");
    const propertyId = uuid(form, "property_id") ?? undefined;
    const vendorId = uuid(form, "vendor_id") ?? undefined;
    const memo = text(form, "memo", { max: 200 }) ?? t.description.slice(0, 200);
    const amount = Math.abs(Number(t.amount_cents));
    const moneyIn = Number(t.amount_cents) > 0;
    const sourceType: SourceType =
      !moneyIn && acct.account_type === "expense" ? "expense"
      : acct.account_type === "equity" ? (moneyIn ? "owner_contribution" : "owner_distribution")
      : "adjustment";
    const bankLine = { account: f.gl_account_id, propertyId, ...(moneyIn ? { debitCents: amount } : { creditCents: amount }) };
    const otherLine = { account: acct.id, propertyId, vendorId, ...(moneyIn ? { creditCents: amount } : { debitCents: amount }) };
    const entryId = await postEntry(supabase, {
      entityId: f.entity_id, entryDate: t.posted_on, sourceType, sourceId: t.id, memo,
      lines: [otherLine, bankLine],
    });
    const { data: updated, error } = await supabase.from("bank_transactions").update({
      status: "matched", journal_entry_id: entryId, matched_at: new Date().toISOString(), matched_by: user.id,
    }).eq("id", t.id).eq("status", "unmatched").select("id");
    if (error || !updated?.length) {
      // Someone else handled it first (e.g. a double tap): take our entry back out.
      await reverseEntry(supabase, entryId, t.posted_on, "Duplicate bank categorization");
      if (error) throw error;
      throw new FormError("This transaction was already handled");
    }
    done();
    return { ok: `Recorded to ${acct.name}.` };
  });
}

/** Hide a transaction (e.g. a transfer already recorded elsewhere), or put it back. */
export async function setBankTransactionExcluded(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const t = await txn(supabase, uuid(form, "id", { required: true })!);
    const exclude = form.get("exclude") === "1";
    if (t.status === "matched") throw new FormError("Undo the match first");
    const { error } = await supabase.from("bank_transactions").update({ status: exclude ? "excluded" : "unmatched" }).eq("id", t.id);
    if (error) throw error;
    done();
    return { ok: exclude ? "Excluded." : "Restored." };
  });
}

/** Undo a match. If the entry was created from this transaction, it is reversed in the books. */
export async function unmatchBankTransaction(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const t = await txn(supabase, uuid(form, "id", { required: true })!);
    if (t.status !== "matched" || !t.journal_entry_id) throw new FormError("This transaction isn't matched");
    const { data: entry } = await supabase.from("journal_entries").select("id, source_id").eq("id", t.journal_entry_id).maybeSingle();
    const { error } = await supabase.from("bank_transactions").update({ status: "unmatched", journal_entry_id: null, matched_at: null, matched_by: null }).eq("id", t.id);
    if (error) throw error;
    if (entry && entry.source_id === t.id) await reverseEntry(supabase, entry.id, todayIso(), `Undo bank match: ${t.description}`.slice(0, 200));
    done();
    return { ok: entry?.source_id === t.id ? "Match undone and the entry reversed." : "Match undone." };
  });
}

/** Saves a statement reconciliation: the bank's ending balance against the books on that date. */
export async function saveReconciliation(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const f = await feed(supabase, uuid(form, "feed_id", { required: true })!);
    const date = isoDate(form, "statement_date", { required: true })!;
    const raw = requiredText(form, "statement_balance", 20).replace(/\s/g, "");
    const negative = raw.startsWith("-") || /^\(.*\)$/.test(raw);
    const fd = new FormData();
    fd.set("v", raw.replace(/^-|[()]/g, ""));
    const cents = (dollars(fd, "v", { required: true, allowZero: true }) ?? 0) * (negative ? -1 : 1);
    const book = await bookBalance(supabase, f.gl_account_id, date);
    const { error } = await supabase.from("bank_reconciliations").insert({
      workspace_id: workspace.id, entity_id: f.entity_id, gl_account_id: f.gl_account_id,
      statement_date: date, statement_balance_cents: cents, book_balance_cents: book, notes: text(form, "notes", { max: 500 }),
    });
    if (error) throw error;
    done();
    const diff = cents - book;
    return diff === 0
      ? { ok: "Reconciled: the books match the statement." }
      : { ok: `Saved. The books are off by ${(Math.abs(diff) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })}. Look for unmatched or missing transactions before ${date}.` };
  });
}

// ---------------------------------------------------------------------------
// Plaid (live bank connection). Off until PLAID_CLIENT_ID / PLAID_SECRET are set.
// ---------------------------------------------------------------------------

export async function plaidLinkToken(): Promise<{ token?: string; error?: string }> {
  if (!plaidEnabled()) return { error: "Bank connections aren't switched on yet." };
  const { user } = await requireWorkspace();
  try {
    return { token: await createLinkToken(user.id) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't start the bank connection." };
  }
}

/** After Plaid Link succeeds: store the connection and add a feed (and bank account) for each account. */
export async function plaidFinishLink(entityId: string, publicToken: string, institutionName: string | null): Promise<ActionState> {
  return handle(async () => {
    if (!plaidEnabled()) throw new FormError("Bank connections aren't switched on yet.");
    const { supabase, workspace } = await requireWorkspace();
    if (!/^[0-9a-f-]{36}$/i.test(entityId) || typeof publicToken !== "string" || publicToken.length > 200) throw new FormError("Invalid request");
    const { data: ent } = await supabase.from("entities").select("id").eq("id", entityId).maybeSingle();
    if (!ent) throw new FormError("Owner not found");
    const ex = await exchangePublicToken(publicToken);
    const { data: item, error } = await supabase.from("plaid_items").insert({
      workspace_id: workspace.id, entity_id: entityId, item_id: ex.item_id, access_token_enc: sealToken(ex.access_token),
      institution_name: institutionName?.slice(0, 80) ?? null,
    }).select("id").single();
    if (error) throw error;
    const { accounts } = await getAccounts(ex.access_token);
    let n = 0;
    for (const a of accounts.filter((x) => x.type === "depository" || x.type === "credit")) {
      const name = `${institutionName ?? "Bank"} ${a.name}${a.mask ? ` ••${a.mask}` : ""}`.slice(0, 80);
      const { data: gl, error: glErr } = await supabase.from("gl_accounts").insert({
        workspace_id: workspace.id, entity_id: entityId, code: await nextBankCode(supabase, entityId), name, account_type: "asset", is_bank_account: true,
      }).select("id").single();
      if (glErr) throw glErr;
      const { error: fErr } = await supabase.from("bank_feeds").insert({
        workspace_id: workspace.id, entity_id: entityId, gl_account_id: gl.id, name, institution_name: institutionName?.slice(0, 80) ?? null,
        mask: a.mask && /^\d{2,4}$/.test(a.mask) ? a.mask : null, provider: "plaid", plaid_item_id: item.id, plaid_account_id: a.account_id,
      });
      if (fErr) throw fErr;
      n++;
    }
    await syncItem(supabase, item.id);
    done();
    return { ok: `Connected ${n} account${n === 1 ? "" : "s"}. Transactions are loading.` };
  });
}

async function syncItem(supabase: Supabase, itemId: string) {
  const { data: item } = await supabase.from("plaid_items").select("id, access_token_enc, sync_cursor").eq("id", itemId).maybeSingle();
  if (!item) throw new FormError("Connection not found");
  const { data: feeds } = await supabase.from("bank_feeds").select("id, workspace_id, entity_id, plaid_account_id").eq("plaid_item_id", itemId);
  const r = await syncTransactions(openToken(item.access_token_enc), item.sync_cursor);
  let added = 0;
  for (const f of feeds ?? []) {
    const rows = r.added.filter((t) => t.account_id === f.plaid_account_id && !t.pending && t.amount !== 0).map((t) => ({
      postedOn: t.date, amountCents: -Math.round(t.amount * 100),
      description: (t.merchant_name || t.name || "(no description)").slice(0, 300), externalId: `plaid:${t.transaction_id}`,
    }));
    added += await insertTxns(supabase, f, rows);
    await supabase.from("bank_feeds").update({ last_synced_at: new Date().toISOString() }).eq("id", f.id);
  }
  if (r.removed.length) {
    await supabase.from("bank_transactions").update({ status: "excluded" }).in("external_id", r.removed.map((id) => `plaid:${id}`)).eq("status", "unmatched");
  }
  await supabase.from("plaid_items").update({ sync_cursor: r.cursor }).eq("id", itemId);
  return added;
}

export async function syncBankFeed(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    if (!plaidEnabled()) throw new FormError("Bank connections aren't switched on yet.");
    const { supabase } = await requireWorkspace();
    const { data: f } = await supabase.from("bank_feeds").select("plaid_item_id").eq("id", uuid(form, "feed_id", { required: true })!).maybeSingle();
    if (!f?.plaid_item_id) throw new FormError("This account isn't connected to the bank");
    const n = await syncItem(supabase, f.plaid_item_id);
    done();
    return { ok: n ? `${n} new transaction${n === 1 ? "" : "s"}.` : "Up to date." };
  });
}
