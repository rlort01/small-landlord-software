import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";
import { Button, Card, EmptyState, Field, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { isIsoDate } from "@/lib/dates";
import { money, shortDate, todayIso } from "@/lib/format";
import { SCHEDULE_E_LINE_LABELS } from "@/lib/ledger/schedule-e";
import { accountingContext, withEntity } from "../context";
import { AccountingNav, NoEntity } from "../header";

interface PlRow { gl_account_id: string; code: string; name: string; account_type: string; amount_cents: number }
interface SchedRow { property_id: string | null; schedule_e_line: number; account_type: string; amount_cents: number }

export default function ReportsPage({ searchParams }: PageProps<"/app/accounting/reports">) {
  return (
    <>
      <PageHeader title="Reports" description="Profit and loss for any period, and your Schedule E by property." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <Reports searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Reports({ searchParams }: { searchParams: PageProps<"/app/accounting/reports">["searchParams"] }) {
  const sp = await searchParams;
  const ctx = await accountingContext(sp.entity);
  if (!ctx.entity) return <NoEntity />;
  await io();
  const today = todayIso(ctx.workspace.time_zone);
  const from = isIsoDate(sp.from) ? sp.from : `${today.slice(0, 4)}-01-01`;
  const to = isIsoDate(sp.to) ? sp.to : today;
  const propertyId = typeof sp.property === "string" && sp.property ? sp.property : null;
  const year = typeof sp.year === "string" && /^\d{4}$/.test(sp.year) ? Number(sp.year) : Number(today.slice(0, 4));
  const cash = sp.basis === "cash";
  const entityId = ctx.entity.id;

  const [pl, sched] = await Promise.all([
    ctx.supabase.rpc("profit_and_loss", { p_entity_id: entityId, p_from: from, p_to: to, p_property_id: propertyId }),
    ctx.supabase.from(cash ? "schedule_e_cash" : "schedule_e_summary").select("property_id, schedule_e_line, account_type, amount_cents")
      .eq("entity_id", entityId).eq("tax_year", year),
  ]);
  if (pl.error) throw new Error(pl.error.message);
  if (sched.error) throw new Error(sched.error.message);
  const rows = (pl.data ?? []) as PlRow[];
  const income = rows.filter((r) => r.account_type === "income");
  const expenses = rows.filter((r) => r.account_type === "expense");
  const totalIncome = income.reduce((s, r) => s + Number(r.amount_cents), 0);
  const totalExpenses = expenses.reduce((s, r) => s + Number(r.amount_cents), 0);
  const txLink = (accountId: string) => withEntity("/app/accounting/transactions", entityId, { account: accountId });

  const schedRows = (sched.data ?? []) as SchedRow[];
  const propNames = new Map(ctx.properties.map((p) => [p.id, p.name]));
  const columns = [...new Set(schedRows.map((r) => r.property_id ?? ""))].sort((a, b) =>
    (propNames.get(a) ?? "~").localeCompare(propNames.get(b) ?? "~"));
  const cell = (line: number, col: string) =>
    schedRows.filter((r) => r.schedule_e_line === line && (r.property_id ?? "") === col).reduce((s, r) => s + Number(r.amount_cents), 0);
  const lines = Object.keys(SCHEDULE_E_LINE_LABELS).map(Number);

  return (
    <>
      <AccountingNav entities={ctx.entities} entityId={entityId} current="/app/accounting/reports" />
      <div className="space-y-6">
        <Card title="Profit and loss">
          <form className="mb-4 flex flex-wrap items-end gap-3">
            <input type="hidden" name="entity" value={entityId} />
            <Field label="From"><Input name="from" type="date" defaultValue={from} /></Field>
            <Field label="To"><Input name="to" type="date" defaultValue={to} /></Field>
            <Field label="Property">
              <Select name="property" defaultValue={propertyId ?? ""}>
                <option value="">All properties</option>
                {ctx.properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
            <Button type="submit" variant="secondary">Update</Button>
          </form>
          <p className="mb-3 text-sm text-zinc-500">{shortDate(from)} to {shortDate(to)}{propertyId ? ` · ${propNames.get(propertyId) ?? ""}` : ""}</p>
          {rows.length === 0 ? <EmptyState>No income or expenses in this period.</EmptyState> : (
            <Table head={["Account", "Amount"]}>
              <tr><Td className="font-medium">Income</Td><Td>{null}</Td></tr>
              {income.map((r) => (
                <tr key={r.gl_account_id}><Td className="pl-6"><Link className="hover:underline" href={txLink(r.gl_account_id)}>{r.code} · {r.name}</Link></Td><Td className="tabular-nums">{money(r.amount_cents)}</Td></tr>
              ))}
              <tr><Td className="font-medium">Total income</Td><Td className="font-medium tabular-nums">{money(totalIncome)}</Td></tr>
              <tr><Td className="font-medium">Expenses</Td><Td>{null}</Td></tr>
              {expenses.map((r) => (
                <tr key={r.gl_account_id}><Td className="pl-6"><Link className="hover:underline" href={txLink(r.gl_account_id)}>{r.code} · {r.name}</Link></Td><Td className="tabular-nums">{money(r.amount_cents)}</Td></tr>
              ))}
              <tr><Td className="font-medium">Total expenses</Td><Td className="font-medium tabular-nums">{money(totalExpenses)}</Td></tr>
              <tr><Td className="font-semibold">Net income</Td><Td className="font-semibold tabular-nums">{money(totalIncome - totalExpenses)}</Td></tr>
            </Table>
          )}
        </Card>

        <Card title={`Schedule E, ${year}`}>
          <form className="mb-4 flex flex-wrap items-end gap-3">
            <input type="hidden" name="entity" value={entityId} />
            <Field label="Tax year"><Input name="year" type="number" min={2000} max={2100} defaultValue={year} /></Field>
            <Field label="Basis">
              <Select name="basis" defaultValue={cash ? "cash" : "accrual"}>
                <option value="accrual">Accrual: when rent is charged</option>
                <option value="cash">Cash: when money moves</option>
              </Select>
            </Field>
            <Button type="submit" variant="secondary">Show</Button>
          </form>
          <p className="mb-3 text-sm text-zinc-500">
            {cash
              ? "Rent counts when the tenant pays it and a bill when you pay it. Most small landlords file this way."
              : "Rent counts when it's charged, even if it hasn't been paid, and a bill when it's entered. This matches the profit and loss above."}
          </p>
          {columns.length === 0 ? <EmptyState>Nothing recorded for {year} yet.</EmptyState> : (
            <Table head={["Line", ...columns.map((c) => propNames.get(c) ?? (c ? "Archived property" : "Not assigned")), "Total"]}>
              {lines.map((line) => {
                const total = columns.reduce((s, c) => s + cell(line, c), 0);
                if (!total && line !== 3) return null;
                return (
                  <tr key={line}>
                    <Td>{line}. {SCHEDULE_E_LINE_LABELS[line]}</Td>
                    {columns.map((c) => <Td key={c} className="tabular-nums">{money(cell(line, c))}</Td>)}
                    <Td className="font-medium tabular-nums">{money(total)}</Td>
                  </tr>
                );
              })}
            </Table>
          )}
          <p className="mt-3 text-xs text-zinc-500">
            Amounts not assigned to a property need to be split across properties on your return. Review with your tax preparer.
          </p>
        </Card>
      </div>
    </>
  );
}
