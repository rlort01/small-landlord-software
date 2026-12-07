"use client";

import { useActionState } from "react";
import type { ActionState } from "@/lib/forms";

/** A one-click link-style button bound to a server action that takes an id. */
export function SmallActionButton({ action, id, label, extra }: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>; id: string; label: string; extra?: Record<string, string>;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className="inline">
      <input type="hidden" name="id" value={id} />
      {Object.entries(extra ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <button disabled={pending} className="text-sm font-medium text-emerald-700 hover:underline disabled:opacity-50">{pending ? "…" : label}</button>
      {state?.error && <span role="alert" className="ml-2 text-sm text-red-700">{state.error}</span>}
    </form>
  );
}
