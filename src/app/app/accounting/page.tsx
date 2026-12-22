import Link from "next/link";
import { io } from "next/cache";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card, EmptyState, Field, Input, PageHeader, Select, Stat, Table, Td } from "@/components/ui";
import { recordExpense, recordOwnerTransfer } from "@/lib/actions/accounting";
import { money, shortDate, todayIso } from "@/lib/format";
import { accountingContext, withEntity } from "./context";
import { AccountingNav, NoEntity } from "./header";
import { AccountSelect, AmountField, DateField, OptionalSelect } from "./forms";

export default function AccountingPage({ searchParams }: PageProps<"/app/accounting">) {
  return (
    <>
      <PageHeader title="Accounting" description="Separate books for each owner, ready for Schedule E at tax time." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading your books…</p>}>
        <Overview searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Overview({ searchParams }: { searchParams: PageProps<"/app/accounting">["searchParams"] }) {
  const { entity: entityParam } = await searchParams;
  const ctx = await accountingContext(entityParam);
  if (!ctx.entity) return <NoEntity />;
  await io();
  const today = todayIso(ctx.workspace.time_zone);
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const { supabase, entity } = ctx;

  const [pl, bills, recent] = await Promise.all([
    supabase.rpc("profit_and_loss", { p_entity_id: entity.id, p_from: yearStart, p_to: today }),
    supabase.from("bills").select("amount_cents, due_date").eq("entity_id", entity.id).eq("status", "open"),
    supabase.from("ledger_lines")
      .select("id, journal_entry_id, entry_date, description, account_code, account_name, debit_cents, credit_cents, is_bank_account")
      .eq("entity_id", entity.id).eq("is_bank_account", true)
      .order("entry_date", { ascending: false }).order("created_at", { ascending: false }).limit(10),
  ]);
  const plRows = (pl.data ?? []) as { account_type: string; amount_cents: number }[];
  const income = plRows.filter((r) => r.account_type === "income").reduce((s, r) => s + Number(r.amount_cents), 0);
  const expenses = plRows.filter((r) => r.account_type === "expense").reduce((s, r) => s + Number(r.amount_cents), 0);
  const cash = ctx.banks.reduce((s, b) => s + Number(b.balance_cents), 0);
  const openBills = bills.data ?? [];
  const overdue = openBills.filter((b) => b.due_date && b.due_date < today);
  const reports = withEntity("/app/accounting/reports", entity.id);

  return (
    <>
      <AccountingNav entities={ctx.entities} entityId={entity.id} current="/app/accounting" />
      <div className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Cash in bank" value={money(cash)} hint={`${ctx.banks.length} account${ctx.banks.length === 1 ? "" : "s"}`} href={withEntity("/app/accounting/accounts", entity.id)} />
          <Stat label={`Income ${today.slice(0, 4)}`} value={money(income)} hint="Year to date" href={reports} />
          <Stat label={`Expenses ${today.slice(0, 4)}`} value={money(expenses)} hint="Year to date" href={reports} />
          <Stat label="Unpaid bills" value={money(openBills.reduce((s, b) => s + Number(b.amount_cents), 0))}
            hint={overdue.length ? `${overdue.length} overdue` : `${openBills.length} open`} href={withEntity("/app/accounting/bills", entity.id)} />
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card title="Bank and cash accounts" className="lg:col-span-2">
            <Table head={["Account", "Balance"]}>
              {ctx.banks.map((b) => (
                <tr key={b.gl_account_id}>
                  <Td><Link className="hover:underline" href={withEntity("/app/accounting/transactions", entity.id, { account: b.gl_account_id })}>{b.code} · {b.name}</Link></Td>
                  <Td className="tabular-nums">{money(b.balance_cents)}</Td>
                </tr>
              ))}
            </Table>
            <h3 className="mb-2 mt-6 text-sm font-medium text-zinc-700 dark:text-zinc-300">Recent money in and out</h3>
            <Table head={["Date", "Description", "Account", "In", "Out"]}
              empty={!recent.data?.length && <EmptyState>No bank activity yet.</EmptyState>}>
              {(recent.data ?? []).map((l) => (
                <tr key={l.id}>
                  <Td>{shortDate(l.entry_date)}</Td>
                  <Td>{l.description ?? "—"}</Td>
                  <Td className="text-zinc-500">{l.account_name}</Td>
                  <Td className="tabular-nums">{l.debit_cents ? money(l.debit_cents) : ""}</Td>
                  <Td className="tabular-nums">{l.credit_cents ? money(l.credit_cents) : ""}</Td>
                </tr>
              ))}
            </Table>
            <div className="mt-3 text-right">
              <Link className="text-sm text-brand-700 hover:underline" href={withEntity("/app/accounting/transactions", entity.id)}>All transactions</Link>
            </div>
          </Card>

          <div className="space-y-6">
            <Card title="Record an expense">
              <ActionForm action={recordExpense} submitLabel="Save expense">
                <input type="hidden" name="entity_id" value={entity.id} />
                <DateField name="date" label="Date" defaultValue={today} />
                <AmountField />
                <Field label="What was it for?"><Input name="memo" required maxLength={200} placeholder="Replaced water heater" /></Field>
                <AccountSelect name="expense_account_id" label="Category" accounts={ctx.expenseAccounts} hint="Maps to a Schedule E line." />
                <AccountSelect name="bank_account_id" label="Paid from" accounts={ctx.banks} />
                <OptionalSelect name="property_id" label="Property" options={ctx.properties} none="Not property specific" />
                <OptionalSelect name="vendor_id" label="Vendor" options={ctx.vendors} none="No vendor" />
              </ActionForm>
            </Card>
            <Card title="Owner money in or out">
              <ActionForm action={recordOwnerTransfer} submitLabel="Save">
                <input type="hidden" name="entity_id" value={entity.id} />
                <Field label="Type">
                  <Select name="direction" defaultValue="contribution">
                    <option value="contribution">Owner put money in</option>
                    <option value="distribution">Owner took money out (draw)</option>
                  </Select>
                </Field>
                <DateField name="date" label="Date" defaultValue={today} />
                <AmountField />
                <AccountSelect name="bank_account_id" label="Bank account" accounts={ctx.banks} />
                <Field label="Note"><Input name="memo" maxLength={200} /></Field>
              </ActionForm>
            </Card>
          </div>
        </div>
      </div>
    </>
  );
}
