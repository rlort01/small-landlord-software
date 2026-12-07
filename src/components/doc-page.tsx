import Link from "next/link";
import type { ReactNode } from "react";
import { SkipLogo } from "@/components/brand";
import { BetaBanner } from "@/components/beta-banner";

/** A plain reading page for legal text and guides. */
export function DocPage({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col bg-tan dark:bg-black">
      <BetaBanner />
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-6 py-5">
        <Link href="/" aria-label="SkipPM home"><SkipLogo size={26} /></Link>
        <nav className="flex gap-4 text-sm text-zinc-600 dark:text-zinc-400">
          <Link href="/guide" className="hover:text-brand-900">Tester guide</Link>
          <Link href="/terms" className="hover:text-brand-900">Terms</Link>
          <Link href="/privacy" className="hover:text-brand-900">Privacy</Link>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 pb-16">
        <article className="doc rounded-2xl border border-line bg-white p-8 dark:border-zinc-800 dark:bg-zinc-950">
          <h1 className="font-display text-3xl font-bold text-brand-900 dark:text-white">{title}</h1>
          {subtitle && <div className="mt-2 text-sm text-zinc-500">{subtitle}</div>}
          <div className="mt-6 space-y-4 text-[15px] leading-relaxed text-zinc-700 dark:text-zinc-300">{children}</div>
        </article>
      </main>
    </div>
  );
}

export function H2({ children }: { children: ReactNode }) {
  return <h2 className="pt-4 font-display text-xl font-bold text-brand-900 dark:text-white">{children}</h2>;
}

export function List({ children }: { children: ReactNode }) {
  return <ul className="list-disc space-y-1.5 pl-6">{children}</ul>;
}

export function ReviewNote() {
  return (
    <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
      Beta draft. This document is pending review by our attorney and will be updated before paid plans launch. We&apos;ll tell you by email when it changes.
    </p>
  );
}
