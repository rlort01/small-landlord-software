import { Suspense } from "react";
import { type Message, MessageThread } from "@/components/message-thread";
import { Card, PageHeader } from "@/components/ui";
import { sendTenantMessage } from "@/lib/actions/messages";
import { requireTenant } from "@/lib/auth";
import { DEFAULT_TIME_ZONE } from "@/lib/format";

export default function PortalMessages() {
  return (
    <>
      <PageHeader title="Messages" description="Write to your landlord. For repairs, use Maintenance so the request is tracked." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Conversations /></Suspense>
    </>
  );
}

async function Conversations() {
  const { supabase, tenants, leases } = await requireTenant();
  const { data } = await supabase.from("messages").select("id, tenant_id, sender, body, created_at, read_at")
    .in("tenant_id", tenants.map((t) => t.id)).order("created_at").limit(500);
  for (const t of tenants) {
    if (data?.some((m) => m.tenant_id === t.id && m.sender === "owner" && !m.read_at)) await supabase.rpc("mark_messages_read", { p_tenant_id: t.id });
  }
  return (
    <div className="space-y-6">
      {tenants.map((t) => {
        const lease = leases.find((l) => l.workspace_id === t.workspace_id);
        const owner = lease?.owner_name ?? "your landlord";
        return (
          <Card key={t.id} title={tenants.length > 1 ? `With ${owner}` : undefined}>
            <MessageThread messages={((data ?? []).filter((m) => m.tenant_id === t.id)) as Message[]} me="tenant" tenantId={t.id}
              otherName={owner} timeZone={lease?.time_zone ?? DEFAULT_TIME_ZONE} action={sendTenantMessage} />
          </Card>
        );
      })}
    </div>
  );
}
