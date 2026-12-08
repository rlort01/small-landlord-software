"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { plaidFinishLink, plaidLinkToken } from "@/lib/actions/bank";

type PlaidHandler = { open: () => void };
type PlaidGlobal = {
  create: (o: {
    token: string;
    onSuccess: (publicToken: string, metadata: {
      institution?: { name?: string } | null;
      accounts?: { id: string; name?: string; mask?: string | null }[];
    }) => void;
    onExit: () => void;
  }) => PlaidHandler;
};

export function loadPlaid(): Promise<PlaidGlobal> {
  const w = window as unknown as { Plaid?: PlaidGlobal };
  if (w.Plaid) return Promise.resolve(w.Plaid);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
    s.onload = () => (w.Plaid ? resolve(w.Plaid) : reject(new Error("Plaid failed to load")));
    s.onerror = () => reject(new Error("Plaid failed to load"));
    document.head.appendChild(s);
  });
}

/** Opens Plaid Link; on success stores the connection and creates a feed per account. */
export function PlaidConnectButton({ entityId }: { entityId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setMessage(null);
    try {
      const { token, error } = await plaidLinkToken();
      if (!token) throw new Error(error ?? "Couldn't start the bank connection.");
      const Plaid = await loadPlaid();
      Plaid.create({
        token,
        onSuccess: async (publicToken, metadata) => {
          const res = await plaidFinishLink(entityId, publicToken, metadata.institution?.name ?? null);
          setMessage(res?.error ?? res?.ok ?? null);
          setBusy(false);
          router.refresh();
        },
        onExit: () => setBusy(false),
      }).open();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Couldn't start the bank connection.");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <button type="button" onClick={() => void start()} disabled={busy}
        className="inline-flex items-center justify-center rounded-md bg-coral-500 px-3.5 py-2 text-sm font-semibold text-brand-900 hover:bg-coral-300 disabled:opacity-50">
        {busy ? "Connecting…" : "Connect a bank"}
      </button>
      {message && <p className="text-sm text-zinc-600">{message}</p>}
    </div>
  );
}
