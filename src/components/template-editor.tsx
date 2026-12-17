"use client";

import { useState, useTransition } from "react";
import { ActionForm } from "@/components/action-form";
import { Field, Input, Select } from "@/components/ui";
import { draftTemplateWithSkip, saveTemplate } from "@/lib/actions/esign";
import { MERGE_FIELDS, TEMPLATE_CATEGORIES } from "@/lib/leases/template";

export interface EditableTemplate {
  id: string; name: string; category: string; state: string | null; description: string | null; body: string; ai_assisted: boolean;
}

const box = "w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 dark:border-zinc-700 dark:bg-zinc-900";

/** Name, type and text of one of the owner's templates, with Skip as an optional writing aid. */
export function TemplateEditor({ template, states }: { template?: EditableTemplate; states: [string, string][] }) {
  const [body, setBody] = useState(template?.body ?? "");
  const [category, setCategory] = useState(template?.category ?? "lease");
  const [state, setState] = useState(template?.state ?? "");
  const [instructions, setInstructions] = useState("");
  const [aiUsed, setAiUsed] = useState(false);
  const [msg, setMsg] = useState<{ error?: string; ok?: string } | null>(null);
  const [pending, start] = useTransition();

  function draft() {
    start(async () => {
      const fd = new FormData();
      fd.set("instructions", instructions);
      fd.set("category", category);
      fd.set("state", state);
      if (body.trim()) fd.set("current", body);
      const res = await draftTemplateWithSkip(undefined, fd);
      if (res?.draft) { setBody(res.draft); setAiUsed(true); }
      setMsg(res ?? null);
    });
  }

  return (
    <ActionForm action={saveTemplate} submitLabel="Save template">
      {template && <input type="hidden" name="id" value={template.id} />}
      <input type="hidden" name="ai_assisted" value={aiUsed ? "1" : "0"} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name"><Input name="name" required maxLength={120} defaultValue={template?.name ?? ""} placeholder="e.g. 12-month lease, 30-day non-renewal" /></Field>
        <Field label="Type">
          <Select name="category" value={category} onChange={(e) => setCategory(e.target.value)}>
            {TEMPLATE_CATEGORIES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </Select>
        </Field>
        <Field label="State (optional)">
          <Select name="state" value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">Any state</option>
            {states.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </Select>
        </Field>
        <Field label="Note to yourself (optional)"><Input name="description" maxLength={300} defaultValue={template?.description ?? ""} placeholder="When you use it" /></Field>
      </div>

      <div className="space-y-2 rounded-md border border-coral-300 bg-brand-50 p-3 dark:border-zinc-700 dark:bg-zinc-900">
        <p className="text-sm font-medium">Write it with Skip (optional)</p>
        <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={3000} rows={3} className={box}
          placeholder={body.trim() ? "What should Skip change? e.g. add a no-smoking clause, make the tone friendlier" : "Describe the document, e.g. a 30-day notice that I won't renew the lease, sent by email and posted on the door"} />
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={draft} disabled={pending || !instructions.trim()}
            className="rounded-md bg-coral-500 px-3 py-1.5 text-sm font-semibold text-brand-900 hover:bg-coral-300 disabled:opacity-50">
            {pending ? "Writing…" : body.trim() ? "Revise with Skip" : "Draft with Skip"}
          </button>
          <span className="text-xs text-zinc-600 dark:text-zinc-400">
            AI drafts can be wrong or miss your state&apos;s rules. You&apos;re on your own: read every word, resolve each [CONFIRM] note, and get legal advice if you need it.
          </span>
        </div>
        {msg?.error && <p role="alert" className="text-sm text-alert">{msg.error}</p>}
        {msg?.ok && <p role="status" className="text-sm text-brand-800">{msg.ok}</p>}
      </div>

      <label className="block">
        <span className="mb-1 block text-sm font-medium">Text</span>
        <textarea name="body" required rows={24} maxLength={100_000} value={body} onChange={(e) => setBody(e.target.value)} className={`${box} font-mono`}
          placeholder="Write your document here, or ask Skip for a first draft above." />
        <span className="mt-1 block text-xs text-zinc-500">
          These fill in from the lease: {MERGE_FIELDS.map((f) => `{{${f}}}`).join(", ")}. Add your own, like {"{{move_out_date}}"}, and you&apos;ll be asked for them each time you create a document.
        </span>
      </label>
      {/[[](CONFIRM|REMOVED):/.test(body) && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">This text still has [CONFIRM] or [REMOVED] notes. Resolve them before you use it.</p>
      )}
    </ActionForm>
  );
}
