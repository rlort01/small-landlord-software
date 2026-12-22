import Link from "next/link";
import { Suspense } from "react";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { BUSINESS_TIME_ZONE } from "@/lib/format";

export default function MessagesPage() {
  return (
    <>
      <PageHeader title="Messages" description="Conversations with your tenants. Open a tenant to reply; they get a notification and an email." />
      <Card><Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Inbox /></Suspense></Card>
    </>
  );
}

async function Inbox() {
  const { supabase } = await requireWorkspace();
  const { data } = await supabase.from("messages")
    .select("tenant_id, sender, body, created_at, read_at, tenants(first_name, last_name)")
    .order("created_at", { ascending: false }).limit(1000);
  const threads = new Map<string, { name: string; last: string; at: string; from: string; unread: number }>();
  for (const m of data ?? []) {
    const t = m.tenants as unknown as { first_name: string; last_name: string };
    const cur = threads.get(m.tenant_id) ?? { name: `${t.first_name} ${t.last_name}`, last: m.body, at: m.created_at, from: m.sender, unread: 0 };
    if (m.sender === "tenant" && !m.read_at) cur.unread++;
    threads.set(m.tenant_id, cur);
  }
  if (!threads.size) return <EmptyState>No messages yet. Open a tenant and write to them, or wait for them to write from the portal.</EmptyState>;
  return (
    <ul className="divide-y divide-line">
      {[...threads.entries()].map(([id, t]) => (
        <li key={id}>
          <Link href={`/app/tenants/${id}#messages`} className="flex items-start justify-between gap-4 py-3 hover:bg-brand-50/50">
            <div className="min-w-0">
              <p className="font-medium">{t.name} {t.unread > 0 && <Badge tone="amber">{t.unread} new</Badge>}</p>
              <p className="truncate text-sm text-zinc-600">{t.from === "owner" ? "You: " : ""}{t.last}</p>
            </div>
            <span className="shrink-0 text-xs text-zinc-500">{new Date(t.at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: BUSINESS_TIME_ZONE })}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
