import Link from "next/link";
import { ButtonLink, Card, EmptyState } from "@/components/ui";
import { withEntity } from "./context";

const tabs = [
  { href: "/app/accounting", label: "Overview" },
  { href: "/app/accounting/transactions", label: "Transactions" },
  { href: "/app/accounting/bills", label: "Bills" },
  { href: "/app/accounting/bank", label: "Bank feeds" },
  { href: "/app/accounting/accounts", label: "Chart of accounts" },
  { href: "/app/accounting/reports", label: "Reports" },
];

/** Entity switcher and section tabs for the accounting pages. */
export function AccountingNav({ entities, entityId, current }: { entities: { id: string; name: string }[]; entityId: string; current: string }) {
  return (
    <div className="mb-6 space-y-3">
      {entities.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-zinc-500">Books for</span>
          {entities.map((e) => (
            <Link key={e.id} href={withEntity(current, e.id)}
              className={`rounded-full border px-3 py-1 ${e.id === entityId ? "border-brand-700 bg-brand-50 text-brand-800 dark:bg-brand-950 dark:text-brand-200" : "border-zinc-300 text-zinc-600 hover:border-zinc-400 dark:border-zinc-700"}`}>
              {e.name}
            </Link>
          ))}
        </div>
      )}
      <nav className="flex flex-wrap gap-1 border-b border-line text-sm dark:border-zinc-800">
        {tabs.map((t) => (
          <Link key={t.href} href={withEntity(t.href, entityId)}
            className={`-mb-px border-b-2 px-3 py-2 ${t.href === current ? "border-brand-700 font-medium text-zinc-900 dark:text-white" : "border-transparent text-zinc-500 hover:text-zinc-900 dark:hover:text-white"}`}>
            {t.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

export function NoEntity() {
  return (
    <Card>
      <EmptyState>
        Add an owner or LLC first. Each one keeps its own books.{" "}
        <ButtonLink href="/app/entities" className="ml-2">Add an owner</ButtonLink>
      </EmptyState>
    </Card>
  );
}
