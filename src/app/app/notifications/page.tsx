import { Suspense } from "react";
import { NotificationsList } from "@/components/notifications-list";
import { ButtonLink, PageHeader } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";

export default function NotificationsPage() {
  return (
    <>
      <PageHeader title="Notifications" description="Payments, maintenance, signatures, late rent, lease endings, deposit deadlines and insurance renewals."
        action={<ButtonLink variant="secondary" href="/app/settings">Email settings</ButtonLink>} />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><List /></Suspense>
    </>
  );
}

async function List() {
  const { supabase, user, workspace } = await requireWorkspace();
  const { data } = await supabase.from("notifications").select("id, title, body, link, read_at, created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(100);
  return <NotificationsList items={data ?? []} timeZone={workspace.time_zone} />;
}
