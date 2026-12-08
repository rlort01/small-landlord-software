"use client";

import { useState, useTransition } from "react";
import { draftListingDescription } from "@/lib/actions/listings";

/** The description box, with a button that asks Skip for a first draft. */
export function ListingDescription({ listingId, initial }: { listingId: string; initial: string }) {
  const [value, setValue] = useState(initial);
  const [notes, setNotes] = useState("");
  const [msg, setMsg] = useState<{ error?: string; ok?: string } | null>(null);
  const [pending, start] = useTransition();

  function draft() {
    start(async () => {
      const fd = new FormData();
      fd.set("id", listingId);
      fd.set("notes", notes);
      const res = await draftListingDescription(undefined, fd);
      if (res?.draft) setValue(res.draft);
      setMsg(res ?? null);
    });
  }

  return (
    <div className="space-y-2">
      <span className="block text-sm font-medium">Description</span>
      <textarea name="description" rows={9} maxLength={6000} value={value} onChange={(e) => setValue(e.target.value)}
        className="w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 dark:border-zinc-700 dark:bg-zinc-900"
        placeholder="What makes this home great? Layout, updates, light, the neighborhood, parking, laundry…" />
      <div className="flex flex-wrap items-center gap-2 rounded-md bg-brand-50 p-2 dark:bg-zinc-900">
        <input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1500} placeholder="Optional notes for Skip, e.g. new floors, quiet street"
          className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950" />
        <button type="button" onClick={draft} disabled={pending}
          className="rounded-md bg-coral-500 px-3 py-1.5 text-sm font-semibold text-brand-900 hover:bg-coral-300 disabled:opacity-50">
          {pending ? "Writing…" : "Draft with Skip"}
        </button>
      </div>
      {msg?.error && <p role="alert" className="text-sm text-alert">{msg.error}</p>}
      {msg?.ok && <p role="status" className="text-sm text-brand-800">{msg.ok}</p>}
      <p className="text-xs text-zinc-500">Describe the home, not the renter you want. Fair housing law bars preferences about who may live there.</p>
    </div>
  );
}
