import Link from "next/link";
import { Card, EmptyState } from "@/components/ui";
import { markNotificationsRead } from "@/lib/actions/portal";
import { dateTime } from "@/lib/format";

export interface NotificationRow { id: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string }

export function NotificationsList({ items, timeZone }: { items: NotificationRow[]; timeZone?: string }) {
  const unread = items.some((n) => !n.read_at);
  return (
    <Card>
      {unread && (
        <form action={markNotificationsRead} className="mb-3 text-right">
          <button className="text-sm text-brand-700 hover:underline">Mark all as read</button>
        </form>
      )}
      {!items.length ? <EmptyState>Nothing yet.</EmptyState> : (
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-900">
          {items.map((n) => (
            <li key={n.id} className="flex gap-3 py-3">
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read_at ? "bg-transparent" : "bg-brand-600"}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{n.link ? <Link className="hover:underline" href={n.link}>{n.title}</Link> : n.title}</p>
                {n.body && <p className="text-sm text-zinc-600 dark:text-zinc-400">{n.body}</p>}
                <p className="text-xs text-zinc-400">{dateTime(n.created_at, timeZone)}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
