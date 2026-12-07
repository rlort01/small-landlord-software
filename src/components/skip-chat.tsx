"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { SkipMode, SkipTurn } from "@/lib/skip/history";
import { replyParts } from "@/lib/skip/links";
import { SkipAvatar } from "@/components/brand";

const STARTERS: Record<SkipMode, string[]> = {
  owner: ["Who owes rent right now?", "Any leases ending soon?", "What's the deposit limit in California?"],
  tenant: ["What's my balance?", "How do I pay rent?", "How do I report a leak?"],
};

/** The floating "Ask Skip" helper. Conversation lives only in this browser tab. */
export function SkipChat({ mode }: { mode: SkipMode }) {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<SkipTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [turns, busy, open]);

  async function ask(question: string) {
    const q = question.trim().slice(0, 2000);
    if (!q || busy) return;
    const next: SkipTurn[] = [...turns, { role: "user", content: q }];
    setTurns(next);
    setDraft("");
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/skip", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode, messages: next }),
      });
      const data = (await res.json().catch(() => ({}))) as { reply?: string; error?: string };
      if (!res.ok || !data.reply) {
        setError(data.error ?? "Skip tripped over something. Please try again.");
        setTurns(turns);
        setDraft(q);
      } else {
        setTurns([...next, { role: "assistant", content: data.reply }]);
      }
    } catch {
      setError("Couldn't reach Skip. Check your connection and try again.");
      setTurns(turns);
      setDraft(q);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-brand-900 py-2 pl-2 pr-4 font-display text-sm font-bold text-white shadow-lg ring-2 ring-coral-500/0 transition hover:ring-coral-500"
      >
        <SkipAvatar size={32} onDark />
        Ask Skip
      </button>
    );
  }

  return (
    <section
      aria-label="Skip assistant"
      className="fixed bottom-5 right-5 z-40 flex h-[32rem] max-h-[80vh] w-[22rem] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-2xl border border-line bg-tan shadow-2xl dark:border-brand-800 dark:bg-brand-950"
    >
      <header className="flex items-center gap-3 bg-brand-900 px-4 py-3 text-white">
        <SkipAvatar size={36} mood={busy ? "thinking" : "happy"} onDark />
        <div className="flex-1">
          <p className="font-display text-base font-bold">Skip</p>
          <p className="text-xs text-brand-200">{mode === "owner" ? "Owner helper" : "Resident helper"}</p>
        </div>
        <button onClick={() => setOpen(false)} className="rounded px-2 text-lg leading-none hover:bg-brand-800" aria-label="Close Skip">×</button>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm">
        {turns.length === 0 && (
          <div className="space-y-2">
            <p className="text-zinc-600 dark:text-zinc-400">
              Hi, I&apos;m Skip! Ask me about {mode === "owner" ? "your rentals, who owes, maintenance or state rules" : "your balance, paying rent or maintenance"}.
            </p>
            {STARTERS[mode].map((s) => (
              <button key={s} onClick={() => ask(s)} className="block w-full rounded-full border border-brand-200 bg-white px-3 py-2 text-left font-semibold text-brand-900 hover:bg-brand-50 dark:border-brand-800 dark:bg-brand-900 dark:text-white">
                {s}
              </button>
            ))}
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} className={t.role === "user" ? "flex justify-end" : "flex"}>
            <p className={`max-w-[85%] whitespace-pre-wrap px-3 py-2 leading-snug ${t.role === "user" ? "rounded-2xl rounded-br-sm bg-brand-700 text-white" : "rounded-2xl rounded-bl-sm bg-white text-brand-900 shadow-sm dark:bg-brand-900 dark:text-white"}`}>
              {t.role === "assistant"
                ? replyParts(t.content).map((p, j) => p.href
                  ? <Link key={j} href={p.href} className="font-semibold text-brand-700 underline decoration-coral-500 decoration-2 underline-offset-2 dark:text-brand-200">{p.text}</Link>
                  : <span key={j}>{p.text}</span>)
                : t.content}
            </p>
          </div>
        ))}
        {busy && <p className="text-zinc-500" aria-live="polite">Skip is thinking…</p>}
        {error && <p className="text-alert dark:text-red-400" role="alert">{error}</p>}
        <div ref={end} />
      </div>

      <form
        onSubmit={(e) => { e.preventDefault(); void ask(draft); }}
        className="border-t border-line bg-white p-3 dark:border-brand-800 dark:bg-brand-950"
      >
        <div className="flex gap-2">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={2000}
            placeholder="Ask Skip a question"
            aria-label="Your question for Skip"
            className="flex-1 rounded-lg border border-brand-100 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none dark:border-brand-800 dark:bg-brand-900"
          />
          <button disabled={busy || !draft.trim()} className="rounded-lg bg-coral-500 px-3 py-2 text-sm font-bold text-brand-900 hover:bg-coral-300 disabled:opacity-50">Send</button>
        </div>
        <p className="mt-2 text-[11px] leading-snug text-zinc-500">
          Skip reads only your own records and can make mistakes. General info, not legal advice.
        </p>
      </form>
    </section>
  );
}
