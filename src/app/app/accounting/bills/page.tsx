import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, EmptyState, Field, Input, PageHeader, Table, Td } from "@/components/ui";
import { createBill, payBill } from "@/lib/actions/accounting";
import { money, shortDate, todayIso } from "@/lib/format";
import { accountingContext, withEntity } from "../context";
import { AccountSelect, AmountField, DateField, OptionalSelect } from "../forms";
import { AccountingNav, NoEntity } from "../header";

export default function BillsPage({ searchParams }: PageProps<"/app/accounting/bills">) {
  return (
    <>
      <PageHeader title="Bills" description="Enter bills when they arrive, then mark them paid. Expenses count on the bill date." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <Bills searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Bills({ searchParams }: { searchParams: PageProps<"/app/accounting/bills">["searchParams"] }) {
  const { entity: entityParam } = await searchParams;
  const ctx = await accountingContext(entityParam);
  if (!ctx.entity) return <NoEntity />;
  await io();
  const today = todayIso();
  const { data, error } = await ctx.supabase.from("bills")
    .select("id, payee, vendor_id, bill_date, due_date, amount_cents, status, paid_on, memo, property_id, expense_account_id")
    .eq("entity_id", ctx.entity.id)
    .order("status").order("due_date", { ascending: true, nullsFirst: false }).limit(300);
  if (error) throw new Error(error.message);
  const open = (data ?? []).filter((b) => b.status === "open");
  const paid = (data ?? []).filter((b) => b.status === "paid");
  const accounts = new Map(ctx.accounts.map((a) => [a.gl_account_id, a.name]));

  return (
    <>
      <AccountingNav entities={ctx.entities} entityId={ctx.entity.id} current="/app/accounting/bills" />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title={`Unpaid (${money(open.reduce((s, b) => s + Number(b.amount_cents), 0))})`}>
            <Table head={["Due", "From", "Category", "Amount", "Pay"]} empty={!open.length && <EmptyState>No unpaid bills.</EmptyState>}>
              {open.map((b) => (
                <tr key={b.id} className="align-top">
                  <Td>{b.due_date ? (b.due_date < today ? <Badge tone="red">{shortDate(b.due_date)}</Badge> : shortDate(b.due_date)) : "—"}</Td>
                  <Td>
                    {b.vendor_id ? <Link className="hover:underline" href={withEntity("/app/accounting/transactions", ctx.entity!.id, { vendor: b.vendor_id })}>{b.payee}</Link> : b.payee}
                    {b.memo && <div className="text-xs text-zinc-500">{b.memo}</div>}
                  </Td>
                  <Td className="text-zinc-500">{accounts.get(b.expense_account_id)}</Td>
                  <Td className="tabular-nums">{money(b.amount_cents)}</Td>
                  <Td>
                    <ActionForm action={payBill} submitLabel="Mark paid" className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="id" value={b.id} />
                      <Input name="paid_on" type="date" required defaultValue={today} aria-label="Paid on" />
                      <select name="bank_account_id" aria-label="Paid from" className="rounded-md border border-zinc-300 px-2 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900">
                        {ctx.banks.map((a) => <option key={a.gl_account_id} value={a.gl_account_id}>{a.name}</option>)}
                      </select>
                    </ActionForm>
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card title="Paid">
            <Table head={["Paid", "From", "Category", "Amount"]} empty={!paid.length && <EmptyState>No paid bills yet.</EmptyState>}>
              {paid.map((b) => (
                <tr key={b.id}>
                  <Td>{shortDate(b.paid_on)}</Td>
                  <Td>{b.vendor_id ? <Link className="hover:underline" href={withEntity("/app/accounting/transactions", ctx.entity!.id, { vendor: b.vendor_id })}>{b.payee}</Link> : b.payee}</Td>
                  <Td className="text-zinc-500">{accounts.get(b.expense_account_id)}</Td>
                  <Td className="tabular-nums">{money(b.amount_cents)}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
        <Card title="Add a bill">
          <ActionForm action={createBill} submitLabel="Add bill">
            <input type="hidden" name="entity_id" value={ctx.entity.id} />
            <OptionalSelect name="vendor_id" label="Vendor" options={ctx.vendors} none="Not a saved vendor" />
            <Field label="From (if not a saved vendor)"><Input name="payee" maxLength={120} placeholder="City water utility" /></Field>
            <AmountField />
            <div className="grid grid-cols-2 gap-3">
              <DateField name="bill_date" label="Bill date" defaultValue={today} />
              <Field label="Due date"><Input name="due_date" type="date" /></Field>
            </div>
            <AccountSelect name="expense_account_id" label="Category" accounts={ctx.expenseAccounts} />
            <OptionalSelect name="property_id" label="Property" options={ctx.properties} none="Not property specific" />
            <Field label="Note"><Input name="memo" maxLength={200} /></Field>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
