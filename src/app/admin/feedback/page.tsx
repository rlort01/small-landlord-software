import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";
import { Badge, EmptyState, PageHeader, Stat, Table, Td } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { KINDS, PRIORITIES, RECOMMENDATIONS, STATUSES, isKind, isStatus, priorityTone, reviewOrder, storedTriage } from "@/lib/feedback";
import { shortDate } from "@/lib/format";

const FILTERS = {
  review: "To review",
  approved: "Approved",
  needs_info: "Needs info",
  done: "Done",
  closed: "Declined & duplicates",
  all: "All",
} as const;
type Filter = keyof typeof FILTERS;
const MATCH: Record<Filter, (s: string) => boolean> = {
  review: (s) => s === "new" || s === "triaged",
  approved: (s) => s === "approved",
  needs_info: (s) => s === "needs_info",
  done: (s) => s === "done",
  closed: (s) => s === "declined" || s === "duplicate",
  all: () => true,
};

export default function FeedbackQueuePage({ searchParams }: PageProps<"/admin/feedback">) {
  return (
    <>
      <PageHeader title="Bugs & feature requests" description="Claude reviews every submission first: title, summary, priority, effort, a recommendation and a draft reply. You make the call." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Queue searchParams={searchParams} /></Suspense>
    </>
  );
}

async function Queue({ searchParams }: { searchParams: PageProps<"/admin/feedback">["searchParams"] }) {
  const sp = await searchParams;
  const filter: Filter = typeof sp.filter === "string" && sp.filter in FILTERS ? (sp.filter as Filter) : "review";
  const kindFilter = isKind(sp.kind) ? sp.kind : null;
  const { supabase } = await requireStaff();
  await io();
  const { data, error } = await supabase.from("feedback")
    .select("id, kind, message, email, status, priority, triage, triage_error, created_at, duplicate_of")
    .order("created_at", { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  const all = data ?? [];
  const count = (f: Filter) => all.filter((r) => MATCH[f](r.status)).length;
  const rows = reviewOrder(all.filter((r) => MATCH[filter](r.status) && (!kindFilter || r.kind === kindFilter)));
  const urgent = all.filter((r) => MATCH.review(r.status) && r.priority === "urgent").length;
  const href = (f: Filter, k: string | null = kindFilter) => `/admin/feedback?filter=${f}${k ? `&kind=${k}` : ""}`;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-4">
        <Stat label="To review" value={count("review")} href={href("review")} />
        <Stat label="Urgent" value={urgent} hint="Emailed to you right away" />
        <Stat label="Approved" value={count("approved")} hint="Your build list" href={href("approved")} />
        <Stat label="Needs info" value={count("needs_info")} href={href("needs_info")} />
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        {(Object.keys(FILTERS) as Filter[]).map((f) => (
          <Link key={f} href={href(f)} className={`rounded-full border px-3 py-1 ${f === filter ? "border-brand-700 bg-brand-700 text-white" : "border-line bg-white dark:border-zinc-800 dark:bg-zinc-950"}`}>
            {FILTERS[f]} ({count(f)})
          </Link>
        ))}
        <span className="mx-2 text-zinc-300">|</span>
        <Link href={href(filter, null)} className={!kindFilter ? "font-semibold" : "text-zinc-500"}>All kinds</Link>
        {(Object.keys(KINDS) as (keyof typeof KINDS)[]).map((k) => (
          <Link key={k} href={href(filter, k)} className={kindFilter === k ? "font-semibold" : "text-zinc-500"}>{KINDS[k]}</Link>
        ))}
      </div>
      <div className="rounded-lg border border-line bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <Table head={["Priority", "Item", "Claude recommends", "From", "Status", "Sent"]}
          empty={!rows.length && <EmptyState>Nothing here. Submissions come from the &ldquo;Send feedback&rdquo; button in the app and tenant portal.</EmptyState>}>
          {rows.map((r) => {
            const t = storedTriage(r.triage, isKind(r.kind) ? r.kind : "idea");
            return (
              <tr key={r.id}>
                <Td>{r.priority ? <Badge tone={priorityTone(r.priority)}>{PRIORITIES[r.priority as keyof typeof PRIORITIES] ?? r.priority}</Badge> : <span className="text-zinc-400">—</span>}</Td>
                <Td>
                  <Link href={`/admin/feedback/${r.id}`} className="font-medium text-brand-700 hover:underline">
                    {t?.title ?? String(r.message).slice(0, 80)}
                  </Link>
                  <div className="text-xs text-zinc-500">
                    {isKind(r.kind) ? KINDS[r.kind] : r.kind}{t ? ` · ${t.area}` : ""}
                    {r.duplicate_of && " · likely duplicate"}{t?.spam && " · looks like spam"}
                    {!t && r.triage_error && " · Claude couldn't review this yet"}
                  </div>
                </Td>
                <Td>{t ? RECOMMENDATIONS[t.recommendation] : "—"}</Td>
                <Td className="text-xs">{r.email ?? "—"}</Td>
                <Td>{isStatus(r.status) ? STATUSES[r.status] : r.status}</Td>
                <Td className="whitespace-nowrap">{shortDate(r.created_at)}</Td>
              </tr>
            );
          })}
        </Table>
      </div>
    </div>
  );
}
