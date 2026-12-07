"use client";

import { useActionState, useState } from "react";
import type { ActionState } from "@/lib/forms";

type Action = (prev: ActionState, form: FormData) => Promise<ActionState>;
const link = "text-sm font-medium hover:underline disabled:opacity-50";

/** Two-step "Remove" control. The server action decides delete vs. archive. */
export function RemoveButton({ action, id, label }: { action: Action; id: string; label: string }) {
  const [confirming, setConfirming] = useState(false);
  const [state, formAction, pending] = useActionState(action, undefined);
  if (state?.error) return <span role="alert" className="text-sm text-red-700">{state.error}</span>;
  if (!confirming) {
    return (
      <button type="button" className={`${link} text-zinc-500`} onClick={() => setConfirming(true)}>
        Remove
      </button>
    );
  }
  return (
    <form action={formAction} className="inline-flex items-center gap-3">
      <input type="hidden" name="id" value={id} />
      <span className="text-sm text-zinc-600">Remove {label}?</span>
      <button type="submit" disabled={pending} className={`${link} text-red-700`}>
        {pending ? "Removing…" : "Yes, remove"}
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
      {state?.error && <span role="alert" className="text-sm text-red-700">{state.error}</span>}
      <button type="submit" disabled={pending} className={`${link} text-emerald-700`}>
        {pending ? "Restoring…" : "Restore"}
      </button>
    </form>
  );
}
