import { io } from "next/cache";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { requireWorkspace } from "@/lib/auth";
import { signOut } from "@/lib/actions/auth";
import { isCurrent } from "@/lib/billing";
import { SkipLogo } from "@/components/brand";
import { FEATURES } from "@/lib/features";
import { SkipChat } from "@/components/skip-chat";
import { BetaBanner } from "@/components/beta-banner";
import { FeedbackLink } from "@/components/feedback-link";

const allNav = [
  { href: "/app", label: "Dashboard" },
  { href: "/app/properties", label: "Properties" },
  { href: "/app/listings", label: "Listings" },
  { href: "/app/applications", label: "Applications" },
  { href: "/app/tenants", label: "Tenants" },
  { href: "/app/messages", label: "Messages" },
  { href: "/app/maintenance", label: "Maintenance" },
  { href: "/app/inspections", label: "Inspections" },
  { href: "/app/vendors", label: "Vendors" },
  { href: "/app/accounting", label: "Accounting" },
  { href: "/app/loans", label: "Loans" },
  { href: "/app/screening", label: "Screening", feature: "screening" },
  { href: "/app/compliance", label: "State rules", feature: "stateRules" },
  { href: "/app/forms", label: "Documents" },
  { href: "/app/templates", label: "Templates" },
  { href: "/app/entities", label: "Owners & LLCs" },
  { href: "/app/team", label: "Team" },
  { href: "/app/billing", label: "Billing" },
  { href: "/app/settings", label: "Settings" },
] as const;
const nav = allNav.filter((n) => !("feature" in n) || FEATURES[n.feature]);

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col bg-tan print:bg-white dark:bg-black">
      <Suspense><TestMode /></Suspense>
      <header className="border-b border-line bg-white print:hidden dark:border-zinc-800 dark:bg-zinc-950">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3">
          <Link href="/app" aria-label="SkipPM dashboard"><SkipLogo size={26} /></Link>
          <nav className="flex flex-wrap gap-4 text-sm text-zinc-600 dark:text-zinc-400">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} className="hover:text-zinc-900 dark:hover:text-white">{n.label}</Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm text-zinc-500">
            <FeedbackLink />
            <Suspense><StaffLink /></Suspense>
            <Link href="/guide" className="hover:text-zinc-900 dark:hover:text-white">Guide</Link>
            <Suspense><Bell /></Suspense>
            <Suspense><WorkspaceName /></Suspense>
            <form action={signOut}>
              <button className="hover:text-zinc-900 dark:hover:text-white">Sign out</button>
            </form>
          </div>
        </div>
      </header>
      <Suspense><PlanEnded /></Suspense>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8 print:p-0">{children}</main>
      <SkipChat mode="owner" />
    </div>
  );
}

/** Test-mode accounts only: a live account's payments are real. */
async function TestMode() {
  const { workspace } = await requireWorkspace();
  return workspace.billing_mode === "sandbox" ? <BetaBanner /> : null;
}

/** Shown when a trial or plan has ended and the account is read-only. */
async function PlanEnded() {
  const { workspace } = await requireWorkspace();
  await io();
  if (isCurrent(workspace)) return null;
  return (
    <div role="status" className="bg-coral-500 px-4 py-2 text-center text-sm text-brand-900 print:hidden">
      Your {workspace.subscription_status === "trialing" ? "free trial" : "plan"} has ended. Your records are safe, but you can&apos;t make changes until an owner{" "}
      <Link href="/app/billing" className="font-semibold underline">chooses a plan</Link>. Owners with one door can pick Free.
    </div>
  );
}

async function WorkspaceName() {
  const { workspace } = await requireWorkspace();
  return <span>{workspace.name}</span>;
}

async function Bell() {
  const { supabase, user } = await requireWorkspace();
  const { count } = await supabase.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", user.id).is("read_at", null);
  return (
    <Link href="/app/notifications" className="relative hover:text-zinc-900 dark:hover:text-white" aria-label={`Notifications${count ? `, ${count} unread` : ""}`}>
      Notifications
      {!!count && <span className="ml-1 rounded-full bg-brand-700 px-1.5 py-0.5 text-xs font-medium text-white">{count}</span>}
    </Link>
  );
}

/** Shown only to SkipPM staff: the bug and feature-request review queue. */
async function StaffLink() {
  const { supabase } = await requireWorkspace();
  const { data: staff } = await supabase.rpc("is_staff");
  if (staff !== true) return null;
  const { count } = await supabase.from("feedback").select("id", { count: "exact", head: true }).in("status", ["new", "triaged"]);
  return (
    <Link href="/admin/feedback" className="hover:text-zinc-900 dark:hover:text-white">
      Review feedback{!!count && <span className="ml-1 rounded-full bg-coral-500 px-1.5 py-0.5 text-xs font-semibold text-brand-900">{count}</span>}
    </Link>
  );
}
