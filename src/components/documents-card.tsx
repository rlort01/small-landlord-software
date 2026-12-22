import type { SupabaseClient } from "@supabase/supabase-js";
import { RemoveButton } from "@/components/archive-controls";
import { DocumentUploader } from "@/components/document-uploader";
import { PhotoGrid } from "@/components/photo-grid";
import { Badge, Card, EmptyState, Table, Td } from "@/components/ui";
import { SmallActionButton } from "@/components/small-action";
import { removeDocument, toggleDocumentSharing } from "@/lib/actions/records";
import { shortDate } from "@/lib/format";

type Scope = { propertyId?: string; unitId?: string; leaseId?: string; tenantId?: string };

/** Files for one property, unit, lease or tenant, with upload and signed download links. */
export async function DocumentsCard({ supabase, workspace, scope, title = "Attachments", photos = false, allowShare = false }: {
  supabase: SupabaseClient; workspace: { id: string; time_zone: string }; scope: Scope; title?: string; photos?: boolean; allowShare?: boolean;
}) {
  let q = supabase.from("documents").select("id, name, category, storage_path, size_bytes, visible_to_tenant, created_at, content_type");
  if (scope.leaseId) q = q.eq("lease_id", scope.leaseId);
  else if (scope.tenantId) q = q.eq("tenant_id", scope.tenantId);
  else if (scope.unitId) q = q.eq("unit_id", scope.unitId);
  else if (scope.propertyId) q = q.eq("property_id", scope.propertyId);
  const { data } = await q.order("created_at", { ascending: false });
  const rows = (data ?? []).filter((d) => (photos ? d.category === "photo" : d.category !== "photo"));
  const signed = rows.length
    ? (await supabase.storage.from("documents").createSignedUrls(rows.map((d) => d.storage_path), 3600)).data ?? []
    : [];
  const url = new Map(signed.map((s) => [s.path, s.signedUrl]));

  return (
    <Card title={title}>
      {photos ? <PhotoGrid photos={signed} empty="No photos yet." /> : (
        <Table head={["File", "Type", "Size", "Added", ""]} empty={!rows.length && <EmptyState>No attachments yet. Add leases, insurance, receipts, IDs or any other file.</EmptyState>}>
          {rows.map((d) => (
            <tr key={d.id}>
              <Td>
                {url.get(d.storage_path) ? <a className="font-medium hover:underline" href={url.get(d.storage_path)!} target="_blank" rel="noreferrer">{d.name}</a> : d.name}
                {d.visible_to_tenant && <span className="ml-2"><Badge tone="green">Shared</Badge></span>}
              </Td>
              <Td className="capitalize">{d.category}</Td>
              <Td className="whitespace-nowrap text-zinc-500">{fileSize(d.size_bytes)}</Td>
              <Td>{shortDate(d.created_at, workspace.time_zone)}</Td>
              <Td className="text-right">
                <span className="inline-flex gap-4">
                  {allowShare && <SmallActionButton action={toggleDocumentSharing} id={d.id} label={d.visible_to_tenant ? "Unshare" : "Share"} />}
                  <RemoveButton action={removeDocument} id={d.id} label={d.name} />
                </span>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      <div className="mt-4">
        <DocumentUploader workspaceId={workspace.id} {...scope} defaultCategory={photos ? "photo" : "other"} allowShare={allowShare} />
      </div>
    </Card>
  );
}

function fileSize(bytes: number | null) {
  if (bytes == null) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
