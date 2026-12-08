"use client";

import { useEffect, useRef, useState } from "react";
import { sameAddress } from "@/lib/address/parse";
import { US_STATES } from "@/lib/address/states";

const inputClass =
  "w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 dark:border-zinc-700 dark:bg-zinc-900";

type Addr = { line1: string; line2: string; city: string; state: string; postalCode: string };
type Suggestion = { id: string; main: string; secondary: string };
type Check =
  | { kind: "idle" } | { kind: "checking" } | { kind: "verified" } | { kind: "suggest"; match: Addr }
  | { kind: "not_found" } | { kind: "unavailable" };

/**
 * Street, unit, city, state and ZIP inputs with address suggestions as you type
 * (when the Google key is set) and a free US Census check once the address is
 * filled in. Field names match the existing forms: address_line1, address_line2,
 * city, state, postal_code.
 */
export function AddressFields({ defaults, required = true, stateHint, compact = false }: {
  defaults?: Partial<Addr>; required?: boolean; stateHint?: string; compact?: boolean;
}) {
  const [a, setA] = useState<Addr>({
    line1: defaults?.line1 ?? "", line2: defaults?.line2 ?? "", city: defaults?.city ?? "",
    state: (defaults?.state ?? "").toUpperCase(), postalCode: defaults?.postalCode ?? "",
  });
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [check, setCheck] = useState<Check>({ kind: "idle" });
  const session = useRef<string>("");
  const enabled = useRef<boolean | null>(null);
  const lastChecked = useRef<string>(JSON.stringify(defaults ?? {}));

  const set = (patch: Partial<Addr>) => { setA((cur) => ({ ...cur, ...patch })); setCheck({ kind: "idle" }); };

  // Suggestions while typing the street line.
  useEffect(() => {
    if (enabled.current === false || a.line1.trim().length < 4 || !open) return;
    const t = setTimeout(async () => {
      session.current ||= crypto.randomUUID();
      const res = await fetch(`/api/address?${new URLSearchParams({ q: a.line1, s: session.current })}`).catch(() => null);
      const body = await res?.json().catch(() => null) as { enabled?: boolean; suggestions?: Suggestion[] } | null;
      if (body?.enabled === false) enabled.current = false;
      setSuggestions(body?.suggestions ?? []);
    }, 250);
    return () => clearTimeout(t);
  }, [a.line1, open]);

  async function pick(s: Suggestion) {
    setOpen(false);
    setSuggestions([]);
    const res = await fetch(`/api/address?${new URLSearchParams({ place: s.id, s: session.current })}`).catch(() => null);
    session.current = "";
    const body = await res?.json().catch(() => null) as { address?: { line1: string; line2?: string; city: string; state: string; postalCode: string } | null } | null;
    if (body?.address) {
      const next = { ...a, ...body.address, line2: body.address.line2 ?? a.line2 };
      setA(next);
      setCheck({ kind: "verified" });
      lastChecked.current = JSON.stringify(next);
    }
  }

  async function verify(current = a) {
    if (!current.line1 || !current.city || !current.state || !/^\d{5}/.test(current.postalCode)) return;
    const sig = JSON.stringify(current);
    if (sig === lastChecked.current) return;
    lastChecked.current = sig;
    setCheck({ kind: "checking" });
    const res = await fetch("/api/address", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(current) }).catch(() => null);
    const body = await res?.json().catch(() => null) as { status: string; match?: Addr } | null;
    if (body?.status === "verified" && body.match) {
      const m = { ...current, ...body.match, line2: current.line2 };
      setCheck(sameAddress(m, current) ? { kind: "verified" } : { kind: "suggest", match: m });
    } else if (body?.status === "not_found") setCheck({ kind: "not_found" });
    else if (body?.status === "unavailable") setCheck({ kind: "unavailable" });
    else setCheck({ kind: "idle" });
  }

  const label = (text: string) => <span className="mb-1 block text-sm font-medium">{text}</span>;

  return (
    <div className="space-y-3" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) void verify(); }}>
      <div className="relative">
        <label className="block">
          {label("Street address")}
          <input className={inputClass} name="address_line1" required={required} maxLength={200} autoComplete="off"
            value={a.line1} placeholder="Start typing the address"
            onChange={(e) => { set({ line1: e.target.value }); setOpen(true); }}
            onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }} />
        </label>
        {open && suggestions.length > 0 && (
          <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-md border border-line bg-white shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
            {suggestions.map((s) => (
              <li key={s.id}>
                <button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-brand-50 dark:hover:bg-zinc-800"
                  onMouseDown={(e) => e.preventDefault()} onClick={() => void pick(s)}>
                  <span className="font-medium">{s.main}</span> <span className="text-zinc-500">{s.secondary}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <label className="block">
        {label("Apt, suite, unit (optional)")}
        <input className={inputClass} name="address_line2" maxLength={200} value={a.line2} onChange={(e) => set({ line2: e.target.value })} />
      </label>
      <div className={compact ? "grid grid-cols-[1fr_7rem] gap-3" : "grid grid-cols-1 gap-3 sm:grid-cols-[1fr_11rem_8rem]"}>
        <label className={compact ? "col-span-2 block" : "block"}>
          {label("City")}
          <input className={inputClass} name="city" required={required} maxLength={100} value={a.city} onChange={(e) => set({ city: e.target.value })} />
        </label>
        <label className="block">
          {label("State")}
          <select className={inputClass} name="state" required={required} value={a.state} onChange={(e) => set({ state: e.target.value })}>
            <option value="">Choose…</option>
            {US_STATES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </label>
        <label className="block">
          {label("ZIP")}
          <input className={inputClass} name="postal_code" required={required} maxLength={10} inputMode="numeric" pattern="\d{5}(-\d{4})?"
            title="5-digit ZIP, or ZIP+4" value={a.postalCode} onChange={(e) => set({ postalCode: e.target.value })} />
        </label>
      </div>
      {stateHint && <p className="-mt-1 text-xs text-zinc-500">{stateHint}</p>}
      <CheckLine check={check} onAccept={(m) => { setA(m); lastChecked.current = JSON.stringify(m); setCheck({ kind: "verified" }); }} />
    </div>
  );
}

function CheckLine({ check, onAccept }: { check: Check; onAccept: (m: Addr) => void }) {
  if (check.kind === "checking") return <p className="text-xs text-zinc-500">Checking the address…</p>;
  if (check.kind === "verified") return <p className="text-xs text-brand-700 dark:text-brand-300">✓ Address verified</p>;
  if (check.kind === "not_found") return <p className="text-xs text-amber-700">We couldn&apos;t match this address. Double-check the street and ZIP. You can still save it.</p>;
  if (check.kind === "suggest") {
    const m = check.match;
    return (
      <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
        Did you mean <strong>{m.line1}, {m.city}, {m.state} {m.postalCode}</strong>?{" "}
        <button type="button" className="font-medium underline" onClick={() => onAccept(m)}>Use this</button>
      </div>
    );
  }
  return null;
}
