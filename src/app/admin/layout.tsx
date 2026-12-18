import Link from "next/link";
import type { ReactNode } from "react";
import { SkipLogo } from "@/components/brand";

export const metadata = { title: "Staff · SkipPM", robots: { index: false, follow: false } };

/** SkipPM staff area. Each page checks staff access itself (requireStaff). */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col bg-tan dark:bg-black">
      <header className="border-b border-line bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-6 px-6 py-3">
          <Link href="/admin/feedback" aria-label="Staff home"><SkipLogo size={26} /></Link>
          <span className="rounded bg-brand-900 px-2 py-0.5 text-xs font-semibold text-white">Staff</span>
          <nav className="flex gap-4 text-sm text-zinc-600 dark:text-zinc-400">
            <Link href="/admin/feedback" className="hover:text-zinc-900 dark:hover:text-white">Feedback review</Link>
          </nav>
          <Link href="/app" className="ml-auto text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white">Back to the app</Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">{children}</main>
    </div>
  );
}
