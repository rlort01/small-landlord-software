"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { addPhotos } from "@/lib/actions/maintenance";
import { addTenantPhotos } from "@/lib/actions/portal";
import { PHOTO_MAX_BYTES, PHOTO_TYPES, photoPath } from "@/lib/maintenance";
import { createClient } from "@/lib/supabase/client";

/** Uploads photos straight to private storage, then records them on the request. */
export function PhotoUploader({ workspaceId, requestId, asTenant = false }: { workspaceId: string; requestId: string; asTenant?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setMessage(null);
    const supabase = createClient();
    const paths: string[] = [];
    for (const file of Array.from(files).slice(0, 10)) {
      if (!PHOTO_TYPES.includes(file.type)) { setMessage(`${file.name}: only photos can be added.`); continue; }
      if (file.size > PHOTO_MAX_BYTES) { setMessage(`${file.name} is over 10 MB.`); continue; }
      const path = photoPath(workspaceId, requestId, file.name, crypto.randomUUID());
      const { error } = await supabase.storage.from("maintenance-photos").upload(path, file, { contentType: file.type });
      if (error) { setMessage(`${file.name} could not be uploaded.`); continue; }
      paths.push(path);
    }
    if (paths.length) {
      const res = await (asTenant ? addTenantPhotos : addPhotos)(requestId, paths);
      setMessage(res?.error ?? res?.ok ?? null);
      router.refresh();
    }
    setBusy(false);
  }

  return (
    <div className="space-y-2">
      <label className="inline-flex cursor-pointer items-center rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-brand-50 dark:border-zinc-700 dark:hover:bg-zinc-900">
        {busy ? "Uploading…" : "Add photos"}
        <input type="file" accept="image/*" multiple capture="environment" className="sr-only" disabled={busy}
          onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
      </label>
      {message && <p className="text-sm text-zinc-600">{message}</p>}
    </div>
  );
}
