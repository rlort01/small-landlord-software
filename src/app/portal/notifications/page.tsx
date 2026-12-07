import { Suspense } from "react";
import { NotificationsList } from "@/components/notifications-list";
import { PageHeader } from "@/components/ui";
import { requireTenant } from "@/lib/auth";

export default function PortalNotifications() {
  return (
    <>
      <PageHeader title="Notifications" />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><List /></Suspense>
    </>
  );
}

async function List() {
  const { supabase } = await requireTenant();
  const { data } = await supabase.from("notifications").select("id, title, body, link, read_at, created_at").order("created_at", { ascending: false }).limit(100);
  return <NotificationsList items={data ?? []} />;
}
