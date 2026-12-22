import Link from "next/link";
import { Suspense } from "react";
import { RemoveButton } from "@/components/archive-controls";
import { undoEntry } from "@/lib/actions/corrections";
import { undoBlockedReason } from "@/lib/ledger/undo";
import { Card, EmptyState, PageHeader, Table, Td } from "@/components/ui";
import { money, shortDate } from "@/lib/format";
import { accountingContext, withEntity } from "../context";
import { AccountingNav, NoEntity } from "../header";

const SOURCE_LABELS: Record<string, string> = {
  rent_charge: "Rent charge", recurring_charge: "Charge", late_fee: "Late fee", payment: "Payment",
  payment_fee: "Processing fee", deposit_charge: "Deposit", deposit_refund: "Deposit refund",
  deposit_applied: "Deposit applied", expense: "Expense", bill: "Bill", bill_payment: "Bill payment",
  owner_contribution: "Owner contribution", owner_distribution: "Owner draw", opening_balance: "Opening balance",
  adjustment: "Adjustment", reversal: "Reversal",
};

export default function TransactionsPage({ searchParams }: PageProps<"/app/accounting/transactions">) {
  return (
    <>
      <PageHeader title="Transactions" description="Every line in the books, newest first." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <Register searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Register({ searchParams }: { searchParams: PageProps<"/app/accounting/transactions">["searchParams"] }) {
  const sp = await searchParams;
  const ctx = await accountingContext(sp.entity);
  if (!ctx.entity) return <NoEntity />;
  const accountId = typeof sp.account === "string" ? sp.account : undefined;
  const propertyId = typeof sp.property === "string" ? sp.property : undefined;
  const vendorId = typeof sp.vendor === "string" ? sp.vendor : undefined;
  const account = ctx.accounts.find((a) => a.gl_account_id === accountId);

  let q = ctx.supabase.from("ledger_lines")
    .select("id, journal_entry_id, is_reversed, idempotency_key, entry_date, source_type, description, gl_account_id, account_code, account_name, debit_cents, credit_cents, property_id, lease_id")
    .eq("entity_id", ctx.entity.id);
  if (accountId) q = q.eq("gl_account_id", accountId);
  if (propertyId) q = q.eq("property_id", propertyId);
  if (vendorId) q = q.eq("vendor_id", vendorId);
  const { data, error } = await q.order("entry_date", { ascending: false }).order("created_at", { ascending: false }).order("journal_entry_id").limit(500);
  if (error) throw new Error(error.message);
  const props = new Map(ctx.properties.map((p) => [p.id, p.name]));
  const filtered = Boolean(accountId || propertyId || vendorId);

  return (
    <>
      <AccountingNav entities={ctx.entities} entityId={ctx.entity.id} current="/app/accounting/transactions" />
      <Card title={account ? `${account.code} · ${account.name} (balance ${money(account.balance_cents)})` : propertyId ? `Property: ${props.get(propertyId) ?? ""}` : "All transactions"}>
        {filtered && (
          <p className="mb-3 text-sm"><Link className="text-brand-700 hover:underline" href={withEntity("/app/accounting/transactions", ctx.entity.id)}>Clear filter</Link></p>
        )}
        <Table head={["Date", "Type", "Description", "Account", "Property", "Debit", "Credit", ""]}
          empty={!data?.length && <EmptyState>No transactions yet.</EmptyState>}>
          {(data ?? []).map((l, i) => (
            <tr key={l.id}>
              <Td>{shortDate(l.entry_date)}</Td>
              <Td className="text-zinc-500">{SOURCE_LABELS[l.source_type] ?? l.source_type}</Td>
              <Td>{l.lease_id ? <Link className="hover:underline" href={`/app/leases/${l.lease_id}`}>{l.description ?? "—"}</Link> : (l.description ?? "—")}</Td>
              <Td><Link className="hover:underline" href={withEntity("/app/accounting/transactions", ctx.entity!.id, { account: l.gl_account_id })}>{l.account_code} · {l.account_name}</Link></Td>
              <Td>{l.property_id ? <Link className="hover:underline" href={`/app/properties/${l.property_id}`}>{props.get(l.property_id) ?? "Property"}</Link> : ""}</Td>
              <Td className="tabular-nums">{l.debit_cents ? money(l.debit_cents) : ""}</Td>
              <Td className="tabular-nums">{l.credit_cents ? money(l.credit_cents) : ""}</Td>
              <Td>{l.is_reversed ? <span className="text-xs text-zinc-500">Undone</span>
                // One button per entry, on its first line.
                : data[i - 1]?.journal_entry_id !== l.journal_entry_id && !undoBlockedReason(l)
                  && <RemoveButton action={undoEntry} id={l.journal_entry_id} label="this entry" verb="Undo" />}</Td>
            </tr>
          ))}
        </Table>
        {data?.length === 500 && <p className="mt-3 text-xs text-zinc-500">Showing the latest 500 lines.</p>}
      </Card>
    </>
  );
}
