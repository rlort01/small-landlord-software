import { Suspense } from "react";
import { NotificationSettings } from "@/components/notification-settings";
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
  const { supabase, user, leases } = await requireTenant();
  const { data } = await supabase.from("notifications").select("id, title, body, link, read_at, created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(100);
  return (
    <div className="space-y-6">
      <NotificationsList items={data ?? []} timeZone={leases[0]?.time_zone} />
      <NotificationSettings supabase={supabase} userId={user.id} />
    </div>
  );
}
