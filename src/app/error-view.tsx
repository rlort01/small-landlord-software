"use client";

import Link from "next/link";

/** Friendly error screen with the digest so testers can quote it in feedback. */
export function ErrorView({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-lg px-6 py-16 text-center">
      <h1 className="font-display text-2xl font-bold text-brand-900 dark:text-white">Something went wrong</h1>
      <p className="mt-3 text-zinc-600 dark:text-zinc-400">
        Sorry about that. We&apos;ve logged it. You can try again, or tell us what you were doing.
      </p>
      {error.digest && <p className="mt-2 text-xs text-zinc-500">Error code: {error.digest}</p>}
      <div className="mt-6 flex justify-center gap-3">
        <button onClick={reset} className="rounded-md bg-brand-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-800">Try again</button>
        <Link
          href={`/feedback?from=${encodeURIComponent(`error ${error.digest ?? ""}`.trim().slice(0, 100))}`}
          className="rounded-md border border-line px-3.5 py-2 text-sm font-medium text-brand-900 hover:bg-white"
        >
          Report it
        </Link>
      </div>
    </div>
  );
}
