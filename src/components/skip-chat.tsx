"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { SkipMode, SkipTurn } from "@/lib/skip/history";
import { replyParts } from "@/lib/skip/links";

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
        className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-emerald-800 px-4 py-3 text-sm font-medium text-white shadow-lg hover:bg-emerald-700"
      >
        <span aria-hidden className="flex h-6 w-6 items-center justify-center rounded-full bg-lime-300 text-xs font-bold text-emerald-900">S</span>
        Ask Skip
      </button>
    );
  }

  return (
    <section
      aria-label="Skip assistant"
      className="fixed bottom-5 right-5 z-40 flex h-[32rem] max-h-[80vh] w-[22rem] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-950"
    >
      <header className="flex items-center gap-2 bg-emerald-800 px-4 py-3 text-white">
        <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-full bg-lime-300 text-sm font-bold text-emerald-900">S</span>
        <div className="flex-1">
          <p className="text-sm font-semibold">Skip</p>
          <p className="text-xs text-emerald-100">Your quick-answer sidekick</p>
        </div>
        <button onClick={() => setOpen(false)} className="rounded px-2 text-lg leading-none hover:bg-emerald-700" aria-label="Close Skip">×</button>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm">
        {turns.length === 0 && (
          <div className="space-y-2">
            <p className="text-zinc-600 dark:text-zinc-400">
              Hi, I&apos;m Skip! Ask me about {mode === "owner" ? "your rentals, who owes, maintenance or state rules" : "your balance, paying rent or maintenance"}.
            </p>
            {STARTERS[mode].map((s) => (
              <button key={s} onClick={() => ask(s)} className="block w-full rounded-lg border border-zinc-200 px-3 py-2 text-left hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900">
                {s}
              </button>
            ))}
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} className={t.role === "user" ? "flex justify-end" : "flex"}>
            <p className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 ${t.role === "user" ? "bg-emerald-800 text-white" : "bg-zinc-100 text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100"}`}>
              {t.role === "assistant"
                ? replyParts(t.content).map((p, j) => p.href
                  ? <Link key={j} href={p.href} className="font-medium text-emerald-800 underline dark:text-lime-300">{p.text}</Link>
                  : <span key={j}>{p.text}</span>)
                : t.content}
            </p>
          </div>
        ))}
        {busy && <p className="text-zinc-500" aria-live="polite">Skip is thinking…</p>}
        {error && <p className="text-red-700 dark:text-red-400" role="alert">{error}</p>}
        <div ref={end} />
      </div>

      <form
        onSubmit={(e) => { e.preventDefault(); void ask(draft); }}
        className="border-t border-zinc-200 p-3 dark:border-zinc-800"
      >
        <div className="flex gap-2">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={2000}
            placeholder="Ask Skip a question"
            aria-label="Your question for Skip"
            className="flex-1 rounded-lg border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
          />
          <button disabled={busy || !draft.trim()} className="rounded-lg bg-emerald-800 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">Send</button>
        </div>
        <p className="mt-2 text-[11px] leading-snug text-zinc-500">
          Skip reads only your own records and can make mistakes. General info, not legal advice.
        </p>
      </form>
    </section>
  );
}
