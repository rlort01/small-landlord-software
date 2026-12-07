"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

const MAX_BYTES = 10 * 1024 * 1024;
const TYPES = ["application/pdf", "image/jpeg", "image/png", "image/heic", "image/webp"];

/** Lets an applicant upload pay stubs, ID and similar documents with their private status-link key. */
export function ApplicationUploader({ workspaceId, applicationId, accessKey }: { workspaceId: string; applicationId: string; accessKey: string }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const [uploaded, setUploaded] = useState<string[]>([]);

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!files.length) return;
    setBusy(true);
    setMsg({});
    const supabase = createClient();
    try {
      for (const f of files) {
        if (f.size > MAX_BYTES) throw new Error(`${f.name} is over 10 MB`);
        if (!TYPES.includes(f.type)) throw new Error(`${f.name}: upload a PDF or photo (JPG, PNG, HEIC)`);
        const safe = f.name.replace(/[^\w.\-]+/g, "_").slice(-80);
        const path = `${workspaceId}/${applicationId}/${accessKey}/${Date.now()}-${safe}`;
        const { error } = await supabase.storage.from("applications").upload(path, f, { contentType: f.type, upsert: false });
        if (error) throw new Error(error.message);
        const { error: e2 } = await supabase.rpc("register_application_document", {
          p_id: applicationId, p_key: accessKey, p_name: f.name.slice(0, 200), p_path: path, p_size: f.size,
        });
        if (e2) throw new Error(e2.message);
        setUploaded((u) => [...u, f.name]);
      }
      setMsg({ ok: "Uploaded. The owner can see your documents now." });
    } catch (err) {
      setMsg({ error: err instanceof Error ? err.message : "Upload failed" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <label className="inline-flex cursor-pointer items-center rounded-md bg-brand-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-800">
        {busy ? "Uploading…" : "Choose files"}
        <input type="file" multiple accept=".pdf,image/*" className="sr-only" disabled={busy} onChange={onChange} />
      </label>
      <p className="text-xs text-zinc-500">PDF or photos, up to 10 MB each. Pay stubs, offer letter, bank statements or a photo ID.</p>
      {uploaded.length > 0 && <ul className="list-inside list-disc text-sm">{uploaded.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      {msg.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{msg.error}</p>}
      {msg.ok && <p role="status" className="rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-800">{msg.ok}</p>}
    </div>
  );
}
