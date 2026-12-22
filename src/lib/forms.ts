import { unstable_rethrow } from "next/navigation";
import { isIsoDate } from "./dates";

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

/** Beds or baths: a whole or half number, or null when left blank. */
export function roomCount(form: FormData, name: string): number | null {
  const v = text(form, name, { max: 6 });
  if (v === null) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 50 || Math.round(n * 2) !== n * 2) throw new FormError("Beds and baths must be whole or half numbers");
  return n;
}

export function isoDate(form: FormData, name: string, opts: { required?: boolean } = {}): string | null {
  const v = text(form, name, { required: opts.required, max: 10 });
  if (v === null) return null;
  if (!isIsoDate(v)) throw new FormError(`${label(name)} must be a valid date`);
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
    const msg = errorMessage(e);
    const friendly = friendlyDbError(msg);
    // Anything we can't explain to the user goes to the server log, so it can be found later.
    if (friendly === UNKNOWN_ERROR) console.error("action failed:", msg);
    return { error: friendly };
  }
}

/** The message of anything thrown. Supabase returns errors as plain objects, not Error instances. */
export function errorMessage(e: unknown): string {
  if (e && typeof e === "object" && "message" in e && typeof e.message === "string") return e.message;
  return String(e);
}

const UNKNOWN_ERROR = "Something went wrong saving that. Please try again.";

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
  if (/row-level security/i.test(msg)) return "You don't have permission to do that. If your trial or plan has ended, choose a plan under Billing first.";
  const closed = msg.match(/Books for this entity are closed through (\d{4}-\d{2}-\d{2})/i);
  if (closed) return `The books are closed through ${closed[1]}. Use a later date.`;
  if (/Partner ownership .* exceeds 100/i.test(msg)) return "Partner ownership adds up to more than 100%.";
  if (/Reversal date .* is before the original/i.test(msg)) return "That entry is dated in the future, so it can't be undone until then.";
  if (/A workspace needs at least one owner/i.test(msg)) return "There has to be at least one owner.";
  return UNKNOWN_ERROR;
}
