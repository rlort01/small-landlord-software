/** Thumbnails for short-lived signed URLs from private storage. */
export function PhotoGrid({ photos, empty = "No photos yet." }: { photos: { path: string | null; signedUrl: string | null }[]; empty?: string }) {
  const shown = photos.filter((p) => p.signedUrl);
  if (!shown.length) return <p className="mb-3 text-sm text-zinc-500">{empty}</p>;
  return (
    <div className="mb-3 grid grid-cols-3 gap-2">
      {shown.map((s) => (
        <a key={s.path ?? s.signedUrl} href={s.signedUrl!} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-800">
          {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URLs from private storage */}
          <img src={s.signedUrl!} alt="Photo" className="aspect-square w-full object-cover" />
        </a>
      ))}
    </div>
  );
}
