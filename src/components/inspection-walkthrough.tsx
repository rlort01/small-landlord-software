"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { addInspectionPhotos, removeInspectionPhoto, saveInspectionItem } from "@/lib/actions/inspections";
import { CONDITIONS, type Condition } from "@/lib/inspections";
import { createClient } from "@/lib/supabase/client";

export interface WalkItem { id: string; area: string; item: string; condition: Condition | null; notes: string | null }
export interface WalkPhoto { id: string; item_id: string | null; url: string | null }

const tone: Record<Condition, string> = {
  good: "border-brand-700 bg-brand-700 text-white",
  fair: "border-amber-500 bg-amber-500 text-white",
  poor: "border-orange-600 bg-orange-600 text-white",
  damaged: "border-red-700 bg-red-700 text-white",
  na: "border-zinc-500 bg-zinc-500 text-white",
};

/** Shrinks a phone photo to at most 2000px JPEG so uploads are quick on a cell connection. */
async function shrink(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/") || file.size < 900_000) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.82));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file; // e.g. HEIC on a browser that can't decode it: upload as-is
  }
}

export function InspectionWalkthrough({ inspectionId, workspaceId, items: initial, photos, readOnly }: {
  inspectionId: string; workspaceId: string; items: WalkItem[]; photos: WalkPhoto[]; readOnly: boolean;
}) {
  const [items, setItems] = useState(initial);
  const done = items.filter((i) => i.condition).length;
  const areas = [...new Set(items.map((i) => i.area))];
  const firstOpen = areas.find((a) => items.some((i) => i.area === a && !i.condition)) ?? areas[0];

  const patch = (id: string, p: Partial<WalkItem>) => setItems((cur) => cur.map((i) => (i.id === id ? { ...i, ...p } : i)));

  return (
    <div className="space-y-3">
      <div className="sticky top-0 z-10 -mx-1 rounded-md bg-white/95 px-1 py-2 backdrop-blur dark:bg-zinc-950/95">
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium">{done} of {items.length} items checked</span>
          <span className="text-zinc-500">{items.length ? Math.round((done / items.length) * 100) : 0}%</span>
        </div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
          <div className="h-full bg-brand-700 transition-all" style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} />
        </div>
      </div>
      <GeneralPhotos inspectionId={inspectionId} workspaceId={workspaceId} photos={photos.filter((p) => !p.item_id)} readOnly={readOnly} />
      {areas.map((area) => {
        const rows = items.filter((i) => i.area === area);
        const areaDone = rows.filter((i) => i.condition).length;
        return (
          <details key={area} open={area === firstOpen} className="group rounded-lg border border-line bg-white dark:border-zinc-800 dark:bg-zinc-950">
            <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3">
              <span className="font-semibold">{area}</span>
              <span className={`text-sm tabular-nums ${areaDone === rows.length ? "text-brand-700" : "text-zinc-500"}`}>
                {areaDone === rows.length ? "✓ " : ""}{areaDone}/{rows.length}
              </span>
            </summary>
            <ul className="divide-y divide-zinc-100 border-t border-line dark:divide-zinc-900 dark:border-zinc-800">
              {rows.map((i) => (
                <ItemRow key={i.id} item={i} inspectionId={inspectionId} workspaceId={workspaceId} readOnly={readOnly}
                  photos={photos.filter((p) => p.item_id === i.id)} onChange={(p) => patch(i.id, p)} />
              ))}
            </ul>
          </details>
        );
      })}
    </div>
  );
}

function ItemRow({ item, inspectionId, workspaceId, photos, readOnly, onChange }: {
  item: WalkItem; inspectionId: string; workspaceId: string; photos: WalkPhoto[]; readOnly: boolean; onChange: (p: Partial<WalkItem>) => void;
}) {
  const [showNotes, setShowNotes] = useState(Boolean(item.notes));
  const [status, setStatus] = useState<string | null>(null);
  const notesTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function save(p: { condition?: Condition | null; notes?: string | null }) {
    setStatus("Saving…");
    const res = await saveInspectionItem(item.id, p);
    setStatus(res?.error ? res.error : "Saved");
    if (!res?.error) setTimeout(() => setStatus((s) => (s === "Saved" ? null : s)), 1500);
  }

  function pickCondition(c: Condition) {
    const next = item.condition === c ? null : c;
    onChange({ condition: next });
    if (next === "poor" || next === "damaged") setShowNotes(true);
    void save({ condition: next });
  }

  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{item.item}</span>
        {status && <span className={`text-xs ${status === "Saved" || status === "Saving…" ? "text-zinc-500" : "text-alert"}`}>{status}</span>}
      </div>
      <div className="mt-2 grid grid-cols-5 gap-1.5">
        {(Object.keys(CONDITIONS) as Condition[]).map((c) => (
          <button key={c} type="button" disabled={readOnly} onClick={() => pickCondition(c)}
            className={`rounded-md border py-2.5 text-xs font-medium transition disabled:cursor-default sm:text-sm ${item.condition === c ? tone[c] : "border-zinc-300 bg-white text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"}`}>
            {CONDITIONS[c]}
          </button>
        ))}
      </div>
      {(showNotes || item.notes) && (
        <textarea rows={2} disabled={readOnly} defaultValue={item.notes ?? ""} placeholder="What did you see?"
          className="mt-2 w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
          onChange={(e) => {
            const v = e.target.value;
            onChange({ notes: v });
            if (notesTimer.current) clearTimeout(notesTimer.current);
            notesTimer.current = setTimeout(() => void save({ notes: v }), 700);
          }} />
      )}
      <Thumbs photos={photos} readOnly={readOnly} />
      {!readOnly && (
        <div className="mt-2 flex gap-4 text-sm">
          {!showNotes && !item.notes && <button type="button" className="font-medium text-brand-700" onClick={() => setShowNotes(true)}>+ Note</button>}
          <PhotoButton inspectionId={inspectionId} workspaceId={workspaceId} itemId={item.id} label="+ Photo" />
        </div>
      )}
    </li>
  );
}

function GeneralPhotos({ inspectionId, workspaceId, photos, readOnly }: { inspectionId: string; workspaceId: string; photos: WalkPhoto[]; readOnly: boolean }) {
  if (readOnly && !photos.length) return null;
  return (
    <div className="rounded-lg border border-line bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex items-center justify-between">
        <span className="font-semibold">General photos</span>
        {!readOnly && <PhotoButton inspectionId={inspectionId} workspaceId={workspaceId} itemId={null} label="Add photos" camera={false} />}
      </div>
      <Thumbs photos={photos} readOnly={readOnly} />
    </div>
  );
}

function Thumbs({ photos, readOnly }: { photos: WalkPhoto[]; readOnly: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!photos.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {photos.map((p) => (
        <div key={p.id} className="relative">
          {p.url && (
            <a href={p.url} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URLs from private storage */}
              <img src={p.url} alt="Inspection photo" className="h-20 w-20 rounded-md border border-line object-cover dark:border-zinc-800" />
            </a>
          )}
          {!readOnly && (
            <button type="button" aria-label="Remove photo" disabled={pending}
              className="absolute -right-2 -top-2 h-6 w-6 rounded-full bg-zinc-900 text-xs text-white"
              onClick={() => start(async () => { await removeInspectionPhoto(p.id); router.refresh(); })}>×</button>
          )}
        </div>
      ))}
    </div>
  );
}

function PhotoButton({ inspectionId, workspaceId, itemId, label, camera = true }: { inspectionId: string; workspaceId: string; itemId: string | null; label: string; camera?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true);
    setMessage(null);
    const supabase = createClient();
    const paths: string[] = [];
    for (const file of Array.from(list).slice(0, 10)) {
      if (!file.type.startsWith("image/")) { setMessage(`${file.name}: only photos.`); continue; }
      const blob = await shrink(file);
      const ext = blob.type === "image/jpeg" ? "jpg" : (file.name.split(".").pop() ?? "jpg").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "jpg";
      const path = `${workspaceId}/inspections/${inspectionId}/${crypto.randomUUID()}.${ext}`;
      const { error } = await supabase.storage.from("documents").upload(path, blob, { contentType: blob.type || file.type });
      if (error) { setMessage("A photo could not be uploaded. Check your signal and try again."); continue; }
      paths.push(path);
    }
    if (paths.length) {
      const res = await addInspectionPhotos(inspectionId, itemId, paths);
      if (res?.error) setMessage(res.error);
      router.refresh();
    }
    setBusy(false);
  }

  return (
    <span>
      <label className="cursor-pointer font-medium text-brand-700">
        {busy ? "Uploading…" : label}
        <input type="file" accept="image/*" capture={camera ? "environment" : undefined} multiple className="sr-only" disabled={busy}
          onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
      </label>
      {message && <span className="ml-2 text-xs text-alert">{message}</span>}
    </span>
  );
}
