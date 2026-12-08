"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { recordDocuments } from "@/lib/actions/records";
import { createClient } from "@/lib/supabase/client";

const MAX_BYTES = 25 * 1024 * 1024;
const CATEGORIES = ["lease", "notice", "insurance", "inspection", "photo", "receipt", "identification", "tax", "mortgage", "warranty", "other"];

/** Uploads files to the private documents bucket, then records them against a property, unit, lease or tenant. */
export function DocumentUploader(props: {
  workspaceId: string; propertyId?: string; unitId?: string; leaseId?: string; tenantId?: string;
  defaultCategory?: string; allowShare?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [category, setCategory] = useState(props.defaultCategory ?? "other");
  const [share, setShare] = useState(false);
  const [over, setOver] = useState(false);

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true);
    setMessage(null);
    const supabase = createClient();
    const scope = props.leaseId ? `lease-${props.leaseId}` : props.tenantId ? `tenant-${props.tenantId}` : props.unitId ? `unit-${props.unitId}` : `property-${props.propertyId}`;
    const files: { path: string; name: string; contentType: string; size: number }[] = [];
    for (const file of Array.from(list).slice(0, 20)) {
      if (file.size > MAX_BYTES) { setMessage(`${file.name} is over 25 MB.`); continue; }
      const ext = (file.name.split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6) || "bin";
      const path = `${props.workspaceId}/${scope}/${crypto.randomUUID()}.${ext}`;
      const { error } = await supabase.storage.from("documents").upload(path, file, { contentType: file.type || "application/octet-stream" });
      if (error) { setMessage(`${file.name} could not be uploaded.`); continue; }
      files.push({ path, name: file.name, contentType: file.type || "application/octet-stream", size: file.size });
    }
    if (files.length) {
      const res = await recordDocuments({
        files, propertyId: props.propertyId, unitId: props.unitId, leaseId: props.leaseId, tenantId: props.tenantId,
        category, visibleToTenant: share,
      });
      setMessage(res?.error ?? res?.ok ?? null);
      router.refresh();
    }
    setBusy(false);
  }

  const photo = category === "photo";
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (!busy) void upload(e.dataTransfer.files); }}
      className={`rounded-md border-2 border-dashed p-3 transition ${over ? "border-brand-600 bg-brand-50 dark:bg-brand-950" : "border-zinc-200 dark:border-zinc-800"}`}>
      <div className="flex flex-wrap items-center gap-3">
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="File type" className="rounded-md border border-zinc-300 bg-white px-2 py-2 text-sm capitalize dark:border-zinc-700 dark:bg-zinc-900">
          {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        {props.allowShare && (
          <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /> Share with tenant</label>
        )}
        <label className="inline-flex cursor-pointer items-center rounded-md bg-brand-700 px-3 py-2 text-sm font-medium text-white hover:bg-brand-800">
          {busy ? "Uploading…" : photo ? "Add photos" : "Attach files"}
          <input type="file" multiple className="sr-only" disabled={busy} accept={photo ? "image/*" : undefined}
            onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
        </label>
        {photo && (
          <label className="inline-flex cursor-pointer items-center rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-brand-50 sm:hidden dark:border-zinc-700">
            Take photo
            <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={busy}
              onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
          </label>
        )}
        <span className="hidden text-xs text-zinc-500 sm:inline">or drag files here · up to 25 MB each</span>
      </div>
      {message && <p className="mt-2 text-sm text-zinc-600">{message}</p>}
    </div>
  );
}
