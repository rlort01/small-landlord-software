"use client";

import { useActionState, useEffect, useRef, type ReactNode } from "react";
import type { ActionState } from "@/lib/forms";

declare global {
  interface Window { turnstile?: { reset: (widget?: string | HTMLElement) => void } }
}

/** A form bound to a Server Action that shows errors and a pending state. */
export function ActionForm({
  action,
  submitLabel,
  children,
  className = "space-y-4",
}: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
  submitLabel: string;
  children: ReactNode;
  className?: string;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  // A captcha token works once, so get a fresh one after every submit.
  useEffect(() => {
    if (!state || !window.turnstile) return;
    formRef.current?.querySelectorAll<HTMLElement>(".cf-turnstile").forEach((el) => {
      try { window.turnstile?.reset(el); } catch { /* widget not rendered yet */ }
    });
  }, [state]);
  return (
    <form ref={formRef} action={formAction} className={className}>
      {children}
      {state?.error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
          {state.error}
        </p>
      )}
      {state?.ok && (
        <p role="status" className="rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-800 dark:bg-brand-950 dark:text-brand-200">
          {state.ok}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="inline-flex items-center justify-center rounded-md bg-brand-700 px-3.5 py-2 text-sm font-medium text-white transition hover:bg-brand-800 disabled:opacity-50"
      >
        {pending ? "Saving…" : submitLabel}
      </button>
    </form>
  );
}
