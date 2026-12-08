"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { loadPlaid } from "@/components/plaid-connect";
import { tenantBankLinkToken, tenantFinishBankLink } from "@/lib/actions/moov";

/** Tenant links the bank account rent is pulled from (Plaid instant verification, sent to Moov). */
export function TenantBankConnect({ current }: { current: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setMessage(null);
    try {
      const { token, error } = await tenantBankLinkToken();
      if (!token) throw new Error(error ?? "Couldn't start the bank connection.");
      const Plaid = await loadPlaid();
      Plaid.create({
        token,
        onSuccess: async (publicToken, metadata) => {
          const account = metadata.accounts?.[0];
          if (!account) { setMessage("Choose one account to pay from."); setBusy(false); return; }
          const label = [metadata.institution?.name, account.mask ? `••${account.mask}` : null].filter(Boolean).join(" ");
          const res = await tenantFinishBankLink(publicToken, account.id, label);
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
    <div className="mb-4 rounded-md border border-line px-3 py-3 text-sm">
      {current ? <p>Paying by bank from <strong>{current}</strong>.</p> : <p>Connect your bank once to pay rent by ACH for free.</p>}
      <button type="button" onClick={() => void start()} disabled={busy} className="mt-2 font-medium text-brand-700 hover:underline disabled:opacity-50">
        {busy ? "Connecting…" : current ? "Use a different bank account" : "Connect your bank"}
      </button>
      {message && <p className="mt-1 text-zinc-600">{message}</p>}
    </div>
  );
}
