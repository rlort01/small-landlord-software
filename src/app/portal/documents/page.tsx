import Link from "next/link";
import { Suspense } from "react";
import { Badge, Card, EmptyState, PageHeader, Table, Td } from "@/components/ui";
import { requireTenant } from "@/lib/auth";
import { shortDate } from "@/lib/format";

export default function PortalDocuments() {
  return (
    <>
      <PageHeader title="Documents" description="Your lease, documents to sign, and files your landlord shared with you." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Docs /></Suspense>
    </>
  );
}

async function Docs() {
  const { supabase, leases } = await requireTenant();
  const timeZone = leases[0]?.time_zone;
  const [{ data: toSign }, { data: files }] = await Promise.all([
    supabase.from("lease_documents").select("id, title, status, sent_at, completed_at").order("sent_at", { ascending: false }),
    supabase.from("documents").select("id, name, category, storage_path, created_at").order("created_at", { ascending: false }),
  ]);
  const signed = files?.length
    ? (await supabase.storage.from("documents").createSignedUrls(files.map((f) => f.storage_path), 3600)).data ?? []
    : [];
  const url = new Map(signed.map((s) => [s.path, s.signedUrl]));
  return (
    <div className="space-y-6">
      <Card title="Lease documents">
        <Table head={["Document", "Sent", "Status"]} empty={!toSign?.length && <EmptyState>Nothing to sign.</EmptyState>}>
          {(toSign ?? []).map((d) => (
            <tr key={d.id}>
              <Td><Link className="font-medium hover:underline" href={`/portal/documents/${d.id}`}>{d.title}</Link></Td>
              <Td>{shortDate(d.sent_at, timeZone)}</Td>
              <Td><Badge tone={d.status === "signed" ? "green" : d.status === "sent" ? "amber" : "zinc"}>{d.status === "sent" ? "Needs signature" : d.status}</Badge></Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Shared files">
        <Table head={["File", "Type", "Added"]} empty={!files?.length && <EmptyState>No shared files.</EmptyState>}>
          {(files ?? []).map((f) => (
            <tr key={f.id}>
              <Td>{url.get(f.storage_path) ? <a className="font-medium hover:underline" href={url.get(f.storage_path)!} target="_blank" rel="noreferrer">{f.name}</a> : f.name}</Td>
              <Td className="capitalize">{f.category}</Td>
              <Td>{shortDate(f.created_at, timeZone)}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
