import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { SmallActionButton } from "@/components/small-action";
import { Card, EmptyState, Field, Input, PageHeader, Select, Stat, Table, Td, Textarea } from "@/components/ui";
import { archiveLoan, recordLoanPayment, saveLoan, undoLoanPayment } from "@/lib/actions/loans";
import { requireWorkspace } from "@/lib/auth";
import { money, shortDate, todayIso } from "@/lib/format";
import { amortize, loanStatus } from "@/lib/loans";

export default function LoansPage() {
  return (
    <>
      <PageHeader title="Loans" description="Track each mortgage's balance and payoff. Recording a payment splits it into principal and interest in your books, ready for Schedule E." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Loans /></Suspense>
    </>
  );
}

type Loan = {
  id: string; lender: string; loan_number_last4: string | null; original_principal_cents: number; annual_rate: number; term_months: number;
  first_payment_date: string; payment_cents: number | null; escrow_cents: number; notes: string | null; property_id: string;
  properties: { name: string; entity_id: string };
  loan_payments: { id: string; payment_number: number; paid_on: string; principal_cents: number; interest_cents: number; escrow_cents: number }[];
};

async function Loans() {
  const { supabase, workspace } = await requireWorkspace();
  const [{ data, error }, { data: properties }, { data: banks }] = await Promise.all([
    supabase.from("property_loans")
      .select("id, lender, loan_number_last4, original_principal_cents, annual_rate, term_months, first_payment_date, payment_cents, escrow_cents, notes, property_id, properties(name, entity_id), loan_payments(id, payment_number, paid_on, principal_cents, interest_cents, escrow_cents)")
      .is("archived_at", null).order("created_at"),
    supabase.from("properties").select("id, name").is("archived_at", null).order("name"),
    supabase.from("gl_accounts").select("id, name, entity_id").eq("is_bank_account", true).is("archived_at", null).order("code"),
  ]);
  if (error) throw new Error(error.message);
  const loans = (data ?? []) as unknown as Loan[];
  const today = todayIso(workspace.time_zone);
  const statuses = loans.map((l) => loanStatus({
    principalCents: Number(l.original_principal_cents), annualRate: Number(l.annual_rate), termMonths: l.term_months,
    firstPaymentDate: l.first_payment_date, paymentCents: l.payment_cents ? Number(l.payment_cents) : null,
  }, today));
  const totalBalance = statuses.reduce((s, x) => s + x.balanceCents, 0);
  const monthly = loans.reduce((s, l, i) => s + statuses[i].paymentCents + Number(l.escrow_cents), 0);
  const interestYtd = statuses.reduce((s, x) => s + x.interestThisYearCents, 0);

  return (
    <>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Loan balances" value={money(totalBalance)} hint="If every scheduled payment was made" />
        <Stat label="Monthly payments" value={money(monthly)} hint="Principal, interest and escrow" />
        <Stat label={`Interest in ${today.slice(0, 4)}`} value={money(interestYtd)} hint="Scheduled, for the full year" />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {!loans.length && <Card><EmptyState>No loans yet. Add your first mortgage to track its balance.</EmptyState></Card>}
          {loans.map((l, i) => {
            const s = statuses[i];
            const recorded = [...l.loan_payments].sort((a, b) => b.payment_number - a.payment_number);
            const nextNumber = recorded.length ? recorded[0].payment_number + 1 : s.paymentsMade + 1;
            const nextRow = amortize({ principalCents: Number(l.original_principal_cents), annualRate: Number(l.annual_rate), termMonths: l.term_months,
              firstPaymentDate: l.first_payment_date, paymentCents: l.payment_cents ? Number(l.payment_cents) : null }).find((r) => r.number === nextNumber);
            const entityBanks = (banks ?? []).filter((b) => b.entity_id === l.properties.entity_id);
            return (
              <Card key={l.id} title={`${l.properties.name} · ${l.lender}${l.loan_number_last4 ? ` ••${l.loan_number_last4}` : ""}`}>
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  <div><dt className="text-zinc-500">Balance today</dt><dd className="font-semibold">{money(s.balanceCents)}</dd></div>
                  <div><dt className="text-zinc-500">Payment</dt><dd>{money(s.paymentCents)}{Number(l.escrow_cents) ? ` + ${money(l.escrow_cents)} escrow` : ""}</dd></div>
                  <div><dt className="text-zinc-500">Rate / term</dt><dd>{Number(l.annual_rate)}% · {l.term_months / 12} yr</dd></div>
                  <div><dt className="text-zinc-500">Payoff</dt><dd>{shortDate(s.payoffDate)}</dd></div>
                </dl>
                {nextRow ? (
                  <details className="mt-4">
                    <summary className="cursor-pointer text-sm font-medium text-brand-700">Record payment #{nextNumber} (due {shortDate(nextRow.date)}): {money(nextRow.principalCents)} principal, {money(nextRow.interestCents)} interest</summary>
                    <ActionForm action={recordLoanPayment} submitLabel="Record payment" className="mt-3 grid gap-3 sm:grid-cols-2">
                      <input type="hidden" name="loan_id" value={l.id} />
                      {!recorded.length && <input type="hidden" name="start_number" value={nextNumber} />}
                      <Field label="Paid on"><Input name="paid_on" type="date" defaultValue={nextRow.date <= today ? nextRow.date : today} /></Field>
                      <Field label="Paid from">
                        <Select name="bank_account_id" required>{entityBanks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>
                      </Field>
                      {Number(l.escrow_cents) > 0 && (
                        <>
                          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="include_escrow" defaultChecked /> Include {money(l.escrow_cents)} escrow</label>
                          <Field label="Escrow category">
                            <Select name="escrow_account" defaultValue="property_taxes">
                              <option value="property_taxes">Property taxes</option><option value="insurance">Insurance</option><option value="other_expenses">Other</option>
                            </Select>
                          </Field>
                        </>
                      )}
                    </ActionForm>
                  </details>
                ) : <p className="mt-4 text-sm text-brand-800">Paid off.</p>}
                {!!recorded.length && (
                  <div className="mt-4">
                    <Table head={["#", "Paid", "Principal", "Interest", "Escrow", ""]}>
                      {recorded.slice(0, 12).map((p, j) => (
                        <tr key={p.id}>
                          <Td>{p.payment_number}</Td><Td>{shortDate(p.paid_on)}</Td><Td>{money(p.principal_cents)}</Td>
                          <Td>{money(p.interest_cents)}</Td><Td>{money(p.escrow_cents)}</Td>
                          <Td>{j === 0 && <SmallActionButton action={undoLoanPayment} id={p.id} label="Undo" />}</Td>
                        </tr>
                      ))}
                    </Table>
                  </div>
                )}
                <div className="mt-3 flex justify-end"><SmallActionButton action={archiveLoan} id={l.id} label="Archive loan" /></div>
              </Card>
            );
          })}
        </div>
        <Card title="Add a loan">
          {!properties?.length ? <p className="text-sm text-zinc-500">Add a property first.</p> : (
            <ActionForm action={saveLoan} submitLabel="Add loan">
              <Field label="Property"><Select name="property_id" required>{properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
              <Field label="Lender"><Input name="lender" required maxLength={120} /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Original amount"><Input name="principal" required inputMode="decimal" placeholder="240,000" /></Field>
                <Field label="Rate %"><Input name="annual_rate" required inputMode="decimal" placeholder="6.25" /></Field>
                <Field label="Term (years)"><Input name="term_years" required type="number" min={1} max={50} defaultValue={30} /></Field>
                <Field label="First payment"><Input name="first_payment_date" type="date" required /></Field>
                <Field label="P&I payment" hint="Leave blank to calculate."><Input name="payment" inputMode="decimal" /></Field>
                <Field label="Escrow / month"><Input name="escrow" inputMode="decimal" placeholder="0" /></Field>
              </div>
              <Field label="Loan # (last 4)"><Input name="loan_number_last4" maxLength={4} /></Field>
              <Field label="Notes"><Textarea name="notes" rows={2} maxLength={2000} /></Field>
              <p className="text-xs text-zinc-500">Fixed-rate loans only for now. Balances are estimates from the schedule; check your lender statement. So your books balance, enter the loan&apos;s current balance as an opening balance under Accounting before recording payments.</p>
            </ActionForm>
          )}
        </Card>
      </div>
    </>
  );
}
