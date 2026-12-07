"use server";

import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth";
import { type ActionState, FormError, dollars, handle, isoDate, requiredText, text, uuid } from "@/lib/forms";
import { postEntry } from "@/lib/ledger/post";
import {
  billEntry,
  billPaymentEntry,
  expenseEntry,
  openingBalanceEntry,
  ownerTransferEntry,
} from "@/lib/ledger/posting";

type Supabase = Awaited<ReturnType<typeof requireWorkspace>>["supabase"];

const SCHEDULE_E_LINES = new Set([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);

function done(entityId: string) {
  revalidatePath("/app/accounting", "layout");
  revalidatePath("/app");
  return entityId;
}

/** Loads an account of the entity and checks it is the expected kind. */
async function account(supabase: Supabase, entityId: string, id: string, kind: "bank" | "expense" | "income_or_expense") {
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

export async function recordExpense(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const entityId = uuid(form, "entity_id", { required: true })!;
    const amountCents = dollars(form, "amount", { required: true })!;
    const draft = expenseEntry({
      entityId,
      date: isoDate(form, "date", { required: true })!,
      amountCents,
      expenseAccount: await account(supabase, entityId, uuid(form, "expense_account_id", { required: true })!, "expense"),
      paidFromAccount: await account(supabase, entityId, uuid(form, "bank_account_id", { required: true })!, "bank"),
      propertyId: uuid(form, "property_id") ?? undefined,
      vendorId: uuid(form, "vendor_id") ?? undefined,
      memo: requiredText(form, "memo", 200),
    });
    await postEntry(supabase, draft);
    done(entityId);
    return { ok: "Expense recorded." };
  });
}

export async function createBill(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const entityId = uuid(form, "entity_id", { required: true })!;
    const vendorId = uuid(form, "vendor_id");
    let payee = text(form, "payee", { max: 120 });
    if (vendorId) {
      const { data: v } = await supabase.from("vendors").select("name").eq("id", vendorId).maybeSingle();
      if (!v) throw new FormError("Choose a valid vendor");
      payee ??= v.name as string;
    }
    if (!payee) throw new FormError("Choose a vendor or enter who the bill is from");
    const billId = crypto.randomUUID();
    const date = isoDate(form, "bill_date", { required: true })!;
    const amountCents = dollars(form, "amount", { required: true })!;
    const expenseAccountId = await account(supabase, entityId, uuid(form, "expense_account_id", { required: true })!, "expense");
    const propertyId = uuid(form, "property_id");
    const memo = text(form, "memo", { max: 200 });

    const entryId = await postEntry(supabase, billEntry({
      billId, entityId, date, amountCents, expenseAccount: expenseAccountId,
      propertyId: propertyId ?? undefined, vendorId: vendorId ?? undefined,
      memo: memo ? `${payee}: ${memo}` : `Bill from ${payee}`,
    }));
    const { error } = await supabase.from("bills").insert({
      id: billId, workspace_id: workspace.id, entity_id: entityId, vendor_id: vendorId, payee,
      bill_date: date, due_date: isoDate(form, "due_date"), amount_cents: amountCents,
      expense_account_id: expenseAccountId, property_id: propertyId, memo, journal_entry_id: entryId,
    });
    if (error) throw error;
    done(entityId);
    return { ok: "Bill added." };
  });
}

export async function payBill(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const billId = uuid(form, "id", { required: true })!;
    const { data: bill, error } = await supabase
      .from("bills").select("id, entity_id, vendor_id, payee, amount_cents, status").eq("id", billId).maybeSingle();
    if (error) throw error;
    if (!bill || bill.status !== "open") throw new FormError("That bill is not open.");
    const date = isoDate(form, "paid_on", { required: true })!;
    const bank = await account(supabase, bill.entity_id, uuid(form, "bank_account_id", { required: true })!, "bank");
    const entryId = await postEntry(supabase, billPaymentEntry({
      billId, entityId: bill.entity_id, date, amountCents: bill.amount_cents, paidFromAccount: bank,
      vendorId: bill.vendor_id ?? undefined, memo: `Paid ${bill.payee}`,
    }));
    const { error: updError } = await supabase
      .from("bills").update({ status: "paid", paid_on: date, payment_entry_id: entryId }).eq("id", billId);
    if (updError) throw updError;
    done(bill.entity_id);
    return { ok: "Bill paid." };
  });
}

export async function recordOwnerTransfer(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const entityId = uuid(form, "entity_id", { required: true })!;
    const direction = text(form, "direction") === "distribution" ? "distribution" : "contribution";
    await postEntry(supabase, ownerTransferEntry({
      entityId,
      date: isoDate(form, "date", { required: true })!,
      amountCents: dollars(form, "amount", { required: true })!,
      direction,
      bankAccount: await account(supabase, entityId, uuid(form, "bank_account_id", { required: true })!, "bank"),
      memo: text(form, "memo", { max: 200 }) ?? undefined,
    }));
    done(entityId);
    return { ok: direction === "contribution" ? "Owner contribution recorded." : "Owner draw recorded." };
  });
}

/** Next free account code in a range, e.g. 1020-1099 for bank accounts. */
async function nextCode(supabase: Supabase, entityId: string, from: number, to: number, step: number) {
  const { data, error } = await supabase.from("gl_accounts").select("code").eq("entity_id", entityId);
  if (error) throw error;
  const used = new Set((data ?? []).map((a) => a.code as string));
  for (let c = from; c <= to; c += step) if (!used.has(String(c))) return String(c);
  throw new FormError("No more account numbers are free in this range.");
}

export async function createBankAccount(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const entityId = uuid(form, "entity_id", { required: true })!;
    const name = requiredText(form, "name", 80);
    const code = await nextCode(supabase, entityId, 1020, 1099, 10);
    const { data, error } = await supabase.from("gl_accounts").insert({
      workspace_id: workspace.id, entity_id: entityId, code, name, account_type: "asset", is_bank_account: true,
    }).select("id").single();
    if (error) throw error;
    const opening = dollars(form, "opening_balance", { allowZero: true });
    if (opening) {
      await postEntry(supabase, openingBalanceEntry({
        entityId, date: isoDate(form, "opening_date", { required: true })!, amountCents: opening, bankAccount: data.id,
      }));
    }
    done(entityId);
    return { ok: `Bank account ${code} ${name} added.` };
  });
}

export async function createCategory(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const entityId = uuid(form, "entity_id", { required: true })!;
    const type = text(form, "account_type") === "income" ? "income" : "expense";
    const line = Number(text(form, "schedule_e_line") ?? (type === "income" ? 3 : 19));
    if (!SCHEDULE_E_LINES.has(line)) throw new FormError("Choose a Schedule E line");
    const code = type === "income"
      ? await nextCode(supabase, entityId, 4400, 4990, 10)
      : await nextCode(supabase, entityId, 6600, 6990, 10);
    const name = requiredText(form, "name", 80);
    const { error } = await supabase.from("gl_accounts").insert({
      workspace_id: workspace.id, entity_id: entityId, code, name, account_type: type, schedule_e_line: line,
    });
    if (error) throw error;
    done(entityId);
    return { ok: `Category ${code} ${name} added.` };
  });
}
