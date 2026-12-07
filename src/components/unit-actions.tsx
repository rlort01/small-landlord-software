"use client";

import { useActionState, useState } from "react";
import { removeUnit, restoreUnit } from "@/lib/actions/portfolio";

const link = "text-sm font-medium hover:underline disabled:opacity-50";

/** Two-step "Remove" control for a vacant unit (delete if unused, else archive). */
export function RemoveUnitButton({ unitId, label }: { unitId: string; label: string }) {
  const [confirming, setConfirming] = useState(false);
  const [state, action, pending] = useActionState(removeUnit, undefined);
  if (state?.error) return <span role="alert" className="text-sm text-red-700">{state.error}</span>;
  if (!confirming) {
    return (
      <button type="button" className={`${link} text-zinc-500`} onClick={() => setConfirming(true)}>
        Remove
      </button>
    );
  }
  return (
    <form action={action} className="inline-flex items-center gap-3">
      <input type="hidden" name="unit_id" value={unitId} />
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

export function RestoreUnitButton({ unitId }: { unitId: string }) {
  const [state, action, pending] = useActionState(restoreUnit, undefined);
  return (
    <form action={action} className="inline-flex items-center gap-3">
      <input type="hidden" name="unit_id" value={unitId} />
      {state?.error && <span role="alert" className="text-sm text-red-700">{state.error}</span>}
      <button type="submit" disabled={pending} className={`${link} text-emerald-700`}>
        {pending ? "Restoring…" : "Restore"}
      </button>
    </form>
  );
}
