"use client";

import { useActionState, useState } from "react";
import type { ActionState } from "@/lib/forms";

type Action = (prev: ActionState, form: FormData) => Promise<ActionState>;
const link = "text-sm font-medium hover:underline disabled:opacity-50";

/**
 * Two-step control that asks before acting. By default it removes a record, and
 * the server action decides delete vs. archive.
 */
export function RemoveButton({ action, id, label, verb = "Remove" }: { action: Action; id: string; label: string; verb?: string }) {
  const [confirming, setConfirming] = useState(false);
  const [state, formAction, pending] = useActionState(action, undefined);
  if (state?.error) return <span role="alert" className="text-sm text-alert">{state.error}</span>;
  if (!confirming) {
    return (
      <button type="button" className={`${link} text-zinc-500`} onClick={() => setConfirming(true)}>
        {verb}
      </button>
    );
  }
  return (
    <form action={formAction} className="inline-flex items-center gap-3">
      <input type="hidden" name="id" value={id} />
      <span className="text-sm text-zinc-600">{verb} {label}?</span>
      <button type="submit" disabled={pending} className={`${link} text-alert`}>
        {pending ? "Working…" : `Yes, ${verb.toLowerCase()}`}
      </button>
      <button type="button" className={`${link} text-zinc-500`} onClick={() => setConfirming(false)}>
        Cancel
      </button>
    </form>
  );
}

export function RestoreButton({ action, id }: { action: Action; id: string }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className="inline-flex items-center gap-3">
      <input type="hidden" name="id" value={id} />
      {state?.error && <span role="alert" className="text-sm text-alert">{state.error}</span>}
      <button type="submit" disabled={pending} className={`${link} text-brand-700`}>
        {pending ? "Restoring…" : "Restore"}
      </button>
    </form>
  );
}
