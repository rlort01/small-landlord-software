"use server";

import { revalidatePath } from "next/cache";
import { requireWriter } from "@/lib/auth";
import { type ActionState, FormError, dollars, handle, isoDate, text, uuid } from "@/lib/forms";
import { todayIso } from "@/lib/format";
import { loadLease } from "@/lib/jobs/lease-charges";
import { type Supabase, account } from "@/lib/ledger/accounts-db";
import { postEntry, reverseEntry } from "@/lib/ledger/post";
import { settleDepositAtMoveOut } from "@/lib/ledger/posting";
import { undoBlockedReason } from "@/lib/ledger/undo";

const MAX_DEDUCTIONS = 10;

function done(leaseId?: string | null) {
  revalidatePath("/app/accounting", "layout");
  revalidatePath("/app");
  if (leaseId) revalidatePath(`/app/leases/${leaseId}`);
}

/**
 * The date to undo an entry on: its own date, as if it never happened, unless
 * that month's books are closed or the bank account was reconciled past it.
 */
async function undoDate(supabase: Supabase, entry: { id: string; entity_id: string; entry_date: string }, today: string): Promise<string> {
  const later = entry.entry_date > today ? entry.entry_date : today;
  const [{ data: entity, error }, { data: lines, error: linesError }] = await Promise.all([
    supabase.from("entities").select("books_closed_through").eq("id", entry.entity_id).single(),
    supabase.from("ledger_lines").select("gl_account_id").eq("journal_entry_id", entry.id).eq("is_bank_account", true),
  ]);
  if (error) throw error;
  if (linesError) throw linesError;
  if (entity.books_closed_through && entity.books_closed_through >= entry.entry_date) return later;
  if (lines.length) {
    const { data: reconciled, error: recError } = await supabase.from("bank_reconciliations").select("id")
      .in("gl_account_id", lines.map((l) => l.gl_account_id)).gte("statement_date", entry.entry_date).limit(1);
    if (recError) throw recError;
    if (reconciled.length) return later;
  }
  return entry.entry_date;
}

/** Takes back something recorded by mistake by posting its exact opposite. Nothing is erased. */
export async function undoEntry(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const id = uuid(form, "id", { required: true })!;
    const today = todayIso(workspace.time_zone);
    const { data: entry, error } = await supabase.from("journal_entries")
      .select("id, entity_id, entry_date, source_type, source_id, idempotency_key, memo").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!entry) throw new FormError("Entry not found");
    const blocked = undoBlockedReason(entry);
    if (blocked) throw new FormError(blocked);

    const [{ data: reversal }, { data: match }, { data: line }] = await Promise.all([
      supabase.from("journal_entries").select("id").eq("reverses_entry_id", id).maybeSingle(),
      supabase.from("bank_transactions").select("id").eq("journal_entry_id", id).eq("status", "matched").maybeSingle(),
      supabase.from("ledger_lines").select("lease_id").eq("journal_entry_id", id).not("lease_id", "is", null).limit(1).maybeSingle(),
    ]);
    if (reversal) throw new FormError("This was already undone.");
    // A payment that cleared and then bounced really did reach the bank, so it comes back out today.
    if (match && entry.source_type !== "payment") throw new FormError("This is matched to a bank transaction. Undo the match on the Bank page first.");

    const memo = `Undo: ${entry.memo ?? entry.source_type}`.slice(0, 200);
    const date = match ? (entry.entry_date > today ? entry.entry_date : today) : await undoDate(supabase, entry, today);
    if (entry.source_type === "bill") {
      const { data: bill } = await supabase.from("bills").select("status").eq("journal_entry_id", id).maybeSingle();
      if (bill?.status === "paid") throw new FormError("Undo the bill's payment first.");
    }
    await reverseEntry(supabase, id, date, memo);
    if (entry.source_type === "bill") {
      const { error: billError } = await supabase.from("bills").update({ status: "void" }).eq("journal_entry_id", id);
      if (billError) throw billError;
    }
    if (entry.source_type === "bill_payment") {
      const { error: billError } = await supabase.from("bills")
        .update({ status: "open", paid_on: null, payment_entry_id: null }).eq("payment_entry_id", id);
      if (billError) throw billError;
    }
    done(line?.lease_id);
    return { ok: "Undone." };
  });
}

/** Settles the deposit after move-out and saves the itemized statement for the tenant. */
export async function settleDeposit(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const leaseId = uuid(form, "lease_id", { required: true })!;
    const date = isoDate(form, "settled_on", { required: true })!;
    if (date > todayIso(workspace.time_zone)) throw new FormError("The settlement date can't be in the future");
    const lease = await loadLease(supabase, leaseId);
    if (lease.status !== "ended") throw new FormError("End the lease before settling the deposit.");

    const deductions: { description: string; amount_cents: number }[] = [];
    for (let i = 0; i < MAX_DEDUCTIONS; i++) {
      const description = text(form, `deduction_${i}`, { max: 200 });
      const amount = dollars(form, `deduction_amount_${i}`, { allowZero: true });
      if (!description && !amount) continue;
      if (!description || !amount) throw new FormError("Each deduction needs both a description and an amount");
      deductions.push({ description, amount_cents: amount });
    }

    const [{ data: balance, error: balanceError }, { data: clearing, error: clearingError }, bank] = await Promise.all([
      supabase.from("lease_balances").select("balance_due_cents, deposit_held_cents").eq("lease_id", leaseId).single(),
      supabase.from("payments").select("id").eq("lease_id", leaseId).eq("status", "processing").limit(1),
      account(supabase, lease.ctx.entityId, uuid(form, "bank_account_id", { required: true })!, "bank"),
    ]);
    if (balanceError) throw balanceError;
    if (clearingError) throw clearingError;
    if (clearing.length) throw new FormError("A payment from this tenant is still clearing. Settle the deposit once it finishes.");
    if (Number(balance.deposit_held_cents) <= 0) throw new FormError("No deposit is held for this lease.");

    const id = crypto.randomUUID();
    const held = Number(balance.deposit_held_cents);
    const due = Number(balance.balance_due_cents);
    const result = settleDepositAtMoveOut({
      lease: lease.ctx, settlementId: id, date, depositHeldCents: held, balanceDueCents: due,
      damagesCents: deductions.reduce((s, d) => s + d.amount_cents, 0), refundFrom: bank,
    });
    // Saved first: only one open settlement per lease is allowed, so a double tap can't post twice.
    const { error } = await supabase.from("deposit_settlements").insert({
      id, workspace_id: workspace.id, lease_id: leaseId, settled_on: date, deposit_cents: held, balance_before_cents: due,
      deductions, refund_cents: result.refundCents, still_owed_cents: result.stillOwedCents,
      forwarding_address: text(form, "forwarding_address", { max: 300 }),
    });
    if (error) {
      if (/deposit_settlements_one_per_lease/.test(error.message)) throw new FormError("This deposit is already settled.");
      throw error;
    }
    let entryId: string | null = null;
    try {
      entryId = await postEntry(supabase, result.entry);
      const extraId = result.extraCharge ? await postEntry(supabase, result.extraCharge) : null;
      const { error: linkError } = await supabase.from("deposit_settlements")
        .update({ journal_entry_id: entryId, extra_charge_entry_id: extraId }).eq("id", id);
      if (linkError) throw linkError;
    } catch (e) {
      if (entryId) await reverseEntry(supabase, entryId, date, "Deposit settlement didn't finish");
      await supabase.from("deposit_settlements").update({ voided_at: new Date().toISOString() }).eq("id", id);
      throw e;
    }
    const { error: leaseError } = await supabase.from("leases").update({ deposit_returned_on: date }).eq("id", leaseId);
    if (leaseError) throw leaseError;
    revalidatePath("/app/compliance");
    done(leaseId);
    return { ok: "Deposit settled. Print the statement below and send it to the tenant with any refund." };
  });
}

export async function undoDepositSettlement(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const id = uuid(form, "id", { required: true })!;
    const { data: s, error } = await supabase.from("deposit_settlements")
      .select("id, lease_id, voided_at, journal_entry_id, extra_charge_entry_id").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!s || s.voided_at) throw new FormError("This settlement was already undone.");
    const entryIds = [s.extra_charge_entry_id, s.journal_entry_id].filter((x): x is string => Boolean(x));
    const [{ data: matched }, { data: entries, error: entriesError }, { data: reversals }] = await Promise.all([
      supabase.from("bank_transactions").select("id").in("journal_entry_id", entryIds).eq("status", "matched").limit(1),
      supabase.from("journal_entries").select("id, entity_id, entry_date").in("id", entryIds),
      supabase.from("journal_entries").select("reverses_entry_id").in("reverses_entry_id", entryIds),
    ]);
    if (entriesError) throw entriesError;
    if (matched?.length) throw new FormError("The refund is matched to a bank transaction. Undo the match on the Bank page first.");
    const undone = new Set((reversals ?? []).map((r) => r.reverses_entry_id));
    for (const e of entries) {
      if (!undone.has(e.id)) await reverseEntry(supabase, e.id, await undoDate(supabase, e, todayIso(workspace.time_zone)), "Undo: deposit settlement");
    }
    const { error: voidError } = await supabase.from("deposit_settlements").update({ voided_at: new Date().toISOString() }).eq("id", id);
    if (voidError) throw voidError;
    const { error: leaseError } = await supabase.from("leases").update({ deposit_returned_on: null }).eq("id", s.lease_id);
    if (leaseError) throw leaseError;
    revalidatePath("/app/compliance");
    done(s.lease_id);
    return { ok: "Settlement undone." };
  });
}
