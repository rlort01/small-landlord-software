import { unstable_rethrow } from "next/navigation";

/** Shared helpers for reading and validating form posts in Server Actions. */

export type ActionState = { error?: string; ok?: string } | undefined;

export class FormError extends Error {}

export function text(form: FormData, name: string, opts: { required?: boolean; max?: number } = {}): string | null {
  const raw = form.get(name);
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) {
    if (opts.required) throw new FormError(`${label(name)} is required`);
    return null;
  }
  if (value.length > (opts.max ?? 200)) throw new FormError(`${label(name)} is too long`);
  return value;
}

export function requiredText(form: FormData, name: string, max?: number): string {
  return text(form, name, { required: true, max })!;
}

/** Parses a dollar amount like "1,500.00" into integer cents. */
export function dollars(form: FormData, name: string, opts: { required?: boolean; allowZero?: boolean } = {}): number | null {
  const v = text(form, name, { required: opts.required, max: 20 });
  if (v === null) return null;
  const cleaned = v.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) throw new FormError(`${label(name)} must be a dollar amount`);
  const [whole, frac = ""] = cleaned.split(".");
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) throw new FormError(`${label(name)} is too large`);
  if (cents === 0 && !opts.allowZero) throw new FormError(`${label(name)} must be more than zero`);
  return cents;
}

export function integer(form: FormData, name: string, min: number, max: number, fallback?: number): number {
  const v = text(form, name, { max: 10 });
  if (v === null) {
    if (fallback !== undefined) return fallback;
    throw new FormError(`${label(name)} is required`);
  }
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new FormError(`${label(name)} must be between ${min} and ${max}`);
  return n;
}

export function isoDate(form: FormData, name: string, opts: { required?: boolean } = {}): string | null {
  const v = text(form, name, { required: opts.required, max: 10 });
  if (v === null) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) {
    throw new FormError(`${label(name)} must be a valid date`);
  }
  return v;
}

export function uuid(form: FormData, name: string, opts: { required?: boolean } = {}): string | null {
  const v = text(form, name, { required: opts.required, max: 36 });
  if (v === null) return null;
  if (!/^[0-9a-f-]{36}$/i.test(v)) throw new FormError(`Choose a valid ${label(name).toLowerCase()}`);
  return v;
}

function label(name: string): string {
  const s = name.replace(/_id$/, "").replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Runs an action body and turns FormError / database errors into a friendly message. */
export async function handle(fn: () => Promise<ActionState | void>): Promise<ActionState> {
  try {
    return (await fn()) ?? undefined;
  } catch (e) {
    // Let Next.js redirects and not-found signals through.
    unstable_rethrow(e);
    if (e instanceof FormError) return { error: e.message };
    const msg = e instanceof Error ? e.message : String(e);
    return { error: friendlyDbError(msg) };
  }
}

export function friendlyDbError(msg: string): string {
  if (/Door limit reached/i.test(msg)) return msg.replace(/^.*?(Door limit reached)/i, "$1") + ". Upgrade your plan to add more units.";
  if (/tin_last4/.test(msg)) return "Enter only the last 4 digits of the TIN.";
  if (/Entity has active leases/i.test(msg)) return "This owner still has active leases. End them before removing it.";
  if (/Unit has an active lease/i.test(msg)) return "This unit has an active lease. End the lease before removing the unit.";
  if (/archive it instead/i.test(msg)) return "This has lease or ledger history, so it can only be archived.";
  if (/Unit is archived/i.test(msg)) return "That unit is archived. Restore it on its property page before adding a lease.";
  if (/leases_one_active_per_unit/.test(msg)) return "That unit already has an active lease. End it before starting a new one.";
  if (/properties_.*_fkey|violates foreign key/.test(msg)) return "That record is in use and can't be changed this way.";
  if (/duplicate key.*units_property_id_label/.test(msg)) return "This property already has a unit with that name.";
  if (/row-level security/i.test(msg)) return "You don't have permission to do that.";
  return "Something went wrong saving that. Please try again.";
}
