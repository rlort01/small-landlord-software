import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card, Field, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { createBankAccount, createCategory } from "@/lib/actions/accounting";
import { money, todayIso } from "@/lib/format";
import { SCHEDULE_E_LINE_LABELS } from "@/lib/ledger/schedule-e";
import { accountingContext, withEntity } from "../context";
import { DateField } from "../forms";
import { AccountingNav, NoEntity } from "../header";

const GROUPS = [
  { type: "asset", label: "Assets" },
  { type: "liability", label: "Liabilities" },
  { type: "equity", label: "Equity" },
  { type: "income", label: "Income" },
  { type: "expense", label: "Expenses" },
] as const;

export default function AccountsPage({ searchParams }: PageProps<"/app/accounting/accounts">) {
  return (
    <>
      <PageHeader title="Chart of accounts" description="Income and expense categories map to Schedule E lines, so your tax summary builds itself." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <Accounts searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Accounts({ searchParams }: { searchParams: PageProps<"/app/accounting/accounts">["searchParams"] }) {
  const { entity: entityParam } = await searchParams;
  const ctx = await accountingContext(entityParam);
  if (!ctx.entity) return <NoEntity />;
  await io();
  const entityId = ctx.entity.id;
  return (
    <>
      <AccountingNav entities={ctx.entities} entityId={entityId} current="/app/accounting/accounts" />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {GROUPS.map((g) => (
            <Card key={g.type} title={g.label}>
              <Table head={["Code", "Account", g.type === "income" || g.type === "expense" ? "Schedule E" : "", "Balance"]}>
                {ctx.accounts.filter((a) => a.account_type === g.type && !a.archived).map((a) => (
                  <tr key={a.gl_account_id}>
                    <Td className="tabular-nums text-zinc-500">{a.code}</Td>
                    <Td>
                      <Link className="hover:underline" href={withEntity("/app/accounting/transactions", entityId, { account: a.gl_account_id })}>{a.name}</Link>
                      {a.is_bank_account && <span className="ml-2 text-xs text-brand-700">bank</span>}
                    </Td>
                    <Td className="text-xs text-zinc-500">{a.schedule_e_line ? `Line ${a.schedule_e_line}` : ""}</Td>
                    <Td className="tabular-nums">{money(a.balance_cents)}</Td>
                  </tr>
                ))}
              </Table>
            </Card>
          ))}
        </div>
        <div className="space-y-6">
          <Card title="Add a bank account">
            <ActionForm action={createBankAccount} submitLabel="Add bank account">
              <input type="hidden" name="entity_id" value={entityId} />
              <Field label="Name"><Input name="name" required maxLength={80} placeholder="Chase checking ••1234" /></Field>
              <Field label="Opening balance" hint="Optional. What the account held when you started using these books.">
                <Input name="opening_balance" inputMode="decimal" placeholder="0.00" />
              </Field>
              <DateField name="opening_date" label="As of" defaultValue={todayIso(ctx.workspace.time_zone)} />
            </ActionForm>
          </Card>
          <Card title="Add a category">
            <ActionForm action={createCategory} submitLabel="Add category">
              <input type="hidden" name="entity_id" value={entityId} />
              <Field label="Name"><Input name="name" required maxLength={80} placeholder="HOA dues" /></Field>
              <Field label="Type">
                <Select name="account_type" defaultValue="expense">
                  <option value="expense">Expense</option>
                  <option value="income">Income</option>
                </Select>
              </Field>
              <Field label="Schedule E line">
                <Select name="schedule_e_line" defaultValue="19">
                  {Object.entries(SCHEDULE_E_LINE_LABELS).map(([line, label]) => <option key={line} value={line}>Line {line}: {label}</option>)}
                </Select>
              </Field>
            </ActionForm>
          </Card>
        </div>
      </div>
    </>
  );
}
