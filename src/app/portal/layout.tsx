import Link from "next/link";
import type { ReactNode } from "react";
import { signOut } from "@/lib/actions/auth";
import { SkipLogo } from "@/components/brand";
import { SkipChat } from "@/components/skip-chat";
import { FeedbackLink } from "@/components/feedback-link";

const nav = [
  { href: "/portal", label: "Home" },
  { href: "/portal/pay", label: "Pay rent" },
  { href: "/portal/maintenance", label: "Maintenance" },
  { href: "/portal/messages", label: "Messages" },
  { href: "/portal/documents", label: "Documents" },
  { href: "/portal/notifications", label: "Notifications" },
] as const;

export default function PortalLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col bg-tan dark:bg-black">
      <header className="border-b border-line bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3">
          <Link href="/portal" className="flex items-center gap-2" aria-label="SkipPM resident portal home"><SkipLogo size={26} /><span className="text-sm text-zinc-500">Resident portal</span></Link>
          <nav className="flex flex-wrap gap-4 text-sm text-zinc-600 dark:text-zinc-400">
            {nav.map((n) => <Link key={n.href} href={n.href} className="hover:text-zinc-900 dark:hover:text-white">{n.label}</Link>)}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm text-zinc-500">
            <FeedbackLink />
            <form action={signOut}>
              <button className="hover:text-zinc-900 dark:hover:text-white">Sign out</button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-4xl flex-1 px-6 py-8">{children}</main>
      <SkipChat mode="tenant" />
    </div>
  );
}
