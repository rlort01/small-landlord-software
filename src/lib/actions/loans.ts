"use server";

import { revalidatePath } from "next/cache";
import { requireWriter } from "@/lib/auth";
import { type ActionState, FormError, dollars, handle, integer, isoDate, requiredText, text, uuid } from "@/lib/forms";
import { account } from "@/lib/ledger/accounts-db";
import { postEntry, reverseEntry } from "@/lib/ledger/post";
import { validateEntry } from "@/lib/ledger/posting";
import { amortize } from "@/lib/loans";
import { todayIso } from "@/lib/format";

const ESCROW_ACCOUNTS = ["property_taxes", "insurance", "other_expenses"] as const;

export async function saveLoan(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const id = uuid(form, "id");
    const rateRaw = text(form, "annual_rate", { required: true, max: 10 })!.replace("%", "");
    const rate = Number(rateRaw);
    if (!Number.isFinite(rate) || rate < 0 || rate >= 50) throw new FormError("Interest rate must be a percent, like 6.25");
    const years = text(form, "term_years", { max: 4 });
    const termMonths = years ? integer(form, "term_years", 1, 50) * 12 : integer(form, "term_months", 1, 600);
    const row = {
      property_id: uuid(form, "property_id", { required: true })!,
      lender: requiredText(form, "lender", 120),
      loan_number_last4: text(form, "loan_number_last4", { max: 4 }),
      original_principal_cents: dollars(form, "principal", { required: true })!,
      annual_rate: Math.round(rate * 10000) / 10000,
      term_months: termMonths,
      first_payment_date: isoDate(form, "first_payment_date", { required: true })!,
      payment_cents: dollars(form, "payment"),
      escrow_cents: dollars(form, "escrow", { allowZero: true }) ?? 0,
      notes: text(form, "notes", { max: 2000 }),
    };
    const { error } = id
      ? await supabase.from("property_loans").update(row).eq("id", id)
      : await supabase.from("property_loans").insert({ ...row, workspace_id: workspace.id });
    if (error) throw error;
    revalidatePath("/app/loans");
    return { ok: id ? "Loan updated." : "Loan added." };
  });
}

export async function archiveLoan(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWriter();
    const { error } = await supabase.from("property_loans").update({ archived_at: new Date().toISOString() }).eq("id", uuid(form, "id", { required: true })!);
    if (error) throw error;
    revalidatePath("/app/loans");
    return { ok: "Loan archived." };
  });
}

/**
 * Records the next scheduled payment: principal reduces the mortgage liability,
 * interest is a Schedule E expense, and any escrow goes to the chosen expense.
 */
export async function recordLoanPayment(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const loanId = uuid(form, "loan_id", { required: true })!;
    const { data: loan } = await supabase.from("property_loans")
      .select("id, lender, original_principal_cents, annual_rate, term_months, first_payment_date, payment_cents, escrow_cents, property_id, properties(entity_id, name), loan_payments(payment_number)")
      .eq("id", loanId).maybeSingle();
    if (!loan) throw new FormError("Loan not found");
    const made = (loan.loan_payments as unknown as { payment_number: number }[]).map((p) => p.payment_number);
    const n = made.length ? Math.max(...made) + 1 : integer(form, "start_number", 1, 600, 1);
    const row = amortize({
      principalCents: Number(loan.original_principal_cents), annualRate: Number(loan.annual_rate), termMonths: loan.term_months,
      firstPaymentDate: loan.first_payment_date, paymentCents: loan.payment_cents ? Number(loan.payment_cents) : null,
    }).find((r) => r.number === n);
    if (!row) throw new FormError("This loan is paid off.");
    const p = loan.properties as unknown as { entity_id: string; name: string };
    const paidOn = isoDate(form, "paid_on") ?? todayIso(workspace.time_zone);
    const bankId = await account(supabase, p.entity_id, uuid(form, "bank_account_id", { required: true })!, "bank");
    const escrow = form.get("include_escrow") === "on" ? Number(loan.escrow_cents) : 0;
    const escrowKey = (ESCROW_ACCOUNTS as readonly string[]).includes(String(form.get("escrow_account"))) ? String(form.get("escrow_account")) : "property_taxes";
    const dims = { propertyId: loan.property_id };
    const lines = [
      ...(row.principalCents > 0 ? [{ account: "mortgage_payable", debitCents: row.principalCents, ...dims }] : []),
      ...(row.interestCents > 0 ? [{ account: "mortgage_interest", debitCents: row.interestCents, ...dims }] : []),
      ...(escrow > 0 ? [{ account: escrowKey, debitCents: escrow, memo: "Escrow", ...dims }] : []),
      { account: bankId, creditCents: row.principalCents + row.interestCents + escrow, ...dims },
    ];
    // Claim the payment number first so a double click can't post twice.
    const { data: claimed, error } = await supabase.from("loan_payments").insert({
      workspace_id: workspace.id, loan_id: loan.id, payment_number: n, paid_on: paidOn,
      principal_cents: row.principalCents, interest_cents: row.interestCents, escrow_cents: escrow,
    }).select("id").single();
    if (error) {
      if (/duplicate key/.test(error.message)) throw new FormError("That payment is already recorded.");
      throw error;
    }
    try {
      const entryId = await postEntry(supabase, validateEntry({
        entityId: p.entity_id, entryDate: paidOn, sourceType: "expense",
        memo: `${loan.lender} loan payment #${n} (${p.name})`, sourceId: claimed.id, idempotencyKey: `loan_payment:${claimed.id}`, lines,
      }));
      await supabase.from("loan_payments").update({ journal_entry_id: entryId }).eq("id", claimed.id);
    } catch (e) {
      await supabase.from("loan_payments").delete().eq("id", claimed.id);
      throw e;
    }
    revalidatePath("/app/loans");
    revalidatePath("/app/accounting", "layout");
    return { ok: `Payment #${n} recorded in your books.` };
  });
}

export async function undoLoanPayment(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const id = uuid(form, "id", { required: true })!;
    const { data: pay } = await supabase.from("loan_payments").select("id, loan_id, payment_number, journal_entry_id").eq("id", id).maybeSingle();
    if (!pay) throw new FormError("Payment not found");
    const { data: later } = await supabase.from("loan_payments").select("id").eq("loan_id", pay.loan_id).gt("payment_number", pay.payment_number).limit(1);
    if (later?.length) throw new FormError("Undo the most recent payment first.");
    if (pay.journal_entry_id) await reverseEntry(supabase, pay.journal_entry_id, todayIso(workspace.time_zone), `Undo loan payment #${pay.payment_number}`);
    const { error } = await supabase.from("loan_payments").delete().eq("id", id);
    if (error) throw error;
    revalidatePath("/app/loans");
    revalidatePath("/app/accounting", "layout");
    return { ok: "Payment undone and reversed in your books." };
  });
}
