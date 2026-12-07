import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { requireWorkspace } from "@/lib/auth";
import { signOut } from "@/lib/actions/auth";
import { PRODUCT_NAME } from "@/lib/config";

const nav = [
  { href: "/app", label: "Dashboard" },
  { href: "/app/properties", label: "Properties" },
  { href: "/app/tenants", label: "Tenants" },
  { href: "/app/maintenance", label: "Maintenance" },
  { href: "/app/vendors", label: "Vendors" },
  { href: "/app/accounting", label: "Accounting" },
  { href: "/app/entities", label: "Owners & LLCs" },
] as const;

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col bg-zinc-50 dark:bg-black">
      <header className="border-b border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3">
          <Link href="/app" className="font-semibold">{PRODUCT_NAME}</Link>
          <nav className="flex flex-wrap gap-4 text-sm text-zinc-600 dark:text-zinc-400">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} className="hover:text-zinc-900 dark:hover:text-white">{n.label}</Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm text-zinc-500">
            <Suspense><WorkspaceName /></Suspense>
            <form action={signOut}>
              <button className="hover:text-zinc-900 dark:hover:text-white">Sign out</button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">{children}</main>
    </div>
  );
}

async function WorkspaceName() {
  const { workspace } = await requireWorkspace();
  return <span>{workspace.name}</span>;
}
