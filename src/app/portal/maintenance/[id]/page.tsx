import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PhotoGrid } from "@/components/photo-grid";
import { PhotoUploader } from "@/components/photo-uploader";
import { Badge, Card, Detail, PageHeader } from "@/components/ui";
import { requireTenant } from "@/lib/auth";
import { shortDate } from "@/lib/format";
import { CATEGORIES, PRIORITIES, STATUSES, isOpen } from "@/lib/maintenance";

export default function PortalRequest({ params, searchParams }: PageProps<"/portal/maintenance/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Request params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Request({ params, searchParams }: PageProps<"/portal/maintenance/[id]">) {
  const { id } = await params;
  const { new: isNew } = await searchParams;
  const { supabase, leases } = await requireTenant();
  const timeZone = leases[0]?.time_zone;
  const { data: r } = await supabase.from("maintenance_requests")
    .select("id, workspace_id, title, description, category, priority, status, created_at, scheduled_for, completed_on, entry_permitted")
    .eq("id", id).maybeSingle();
  if (!r) notFound();
  const [{ data: updates }, { data: photos }] = await Promise.all([
    supabase.from("maintenance_updates").select("id, body, created_at").eq("request_id", id).order("created_at"),
    supabase.from("maintenance_photos").select("storage_path").eq("request_id", id).order("created_at"),
  ]);
  const signed = photos?.length
    ? (await supabase.storage.from("maintenance-photos").createSignedUrls(photos.map((p) => p.storage_path), 3600)).data ?? []
    : [];
  return (
    <>
      <PageHeader title={r.title} description={`Opened ${shortDate(r.created_at, timeZone)}`} />
      {isNew && <p role="status" className="mb-4 rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-800">Request sent to your landlord. Add photos below if you can.</p>}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Details">
          <dl className="grid grid-cols-2 gap-4">
            <Detail label="Status"><Badge tone={isOpen(r.status) ? "amber" : "green"}>{STATUSES[r.status as keyof typeof STATUSES]}</Badge></Detail>
            <Detail label="Scheduled">{r.scheduled_for ? shortDate(r.scheduled_for) : null}</Detail>
            <Detail label="Type">{CATEGORIES[r.category as keyof typeof CATEGORIES]}</Detail>
            <Detail label="Urgency">{PRIORITIES[r.priority as keyof typeof PRIORITIES]}</Detail>
            <Detail label="Entry if not home">{r.entry_permitted ? "Allowed" : "Not allowed"}</Detail>
            <Detail label="Completed">{r.completed_on ? shortDate(r.completed_on) : null}</Detail>
          </dl>
          {r.description && <p className="mt-4 whitespace-pre-wrap text-sm">{r.description}</p>}
        </Card>
        <Card title="Photos">
          <PhotoGrid photos={signed} />
          {isOpen(r.status) && <PhotoUploader workspaceId={r.workspace_id} requestId={r.id} asTenant />}
        </Card>
        <Card title="Updates" className="lg:col-span-2">
          {!updates?.length ? <p className="text-sm text-zinc-500">No updates yet.</p> : (
            <ul className="space-y-3">
              {updates.map((u) => (
                <li key={u.id} className="text-sm"><span className="text-zinc-500">{shortDate(u.created_at, timeZone)}</span> · <span className="whitespace-pre-wrap">{u.body}</span></li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
