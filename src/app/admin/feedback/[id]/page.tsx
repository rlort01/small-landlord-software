import { io } from "next/cache";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, Detail, Field, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { retriageFeedback, reviewFeedback } from "@/lib/actions/feedback";
import { requireStaff } from "@/lib/auth";
import {
  DECISIONS, EFFORTS, KINDS, PRIORITIES, RECOMMENDATIONS, STATUSES, isKind, isStatus, priorityTone, storedTriage,
} from "@/lib/feedback";
import { shortDate } from "@/lib/format";

export default function FeedbackItemPage({ params }: PageProps<"/admin/feedback/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Item params={params} />
    </Suspense>
  );
}

const DEFAULT_DECISION: Record<string, string> = {
  fix: "approved", build: "approved", consider: "approved", needs_info: "needs_info", answer: "done", decline: "declined", no_action: "done",
};

async function Item({ params }: { params: PageProps<"/admin/feedback/[id]">["params"] }) {
  const { id } = await params;
  const { supabase } = await requireStaff();
  await io();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data: f } = await supabase.from("feedback")
    .select("id, kind, message, page, email, user_agent, created_at, status, priority, triage, triage_error, triaged_at, duplicate_of, staff_note, reply, reviewed_at, replied_at")
    .eq("id", id).maybeSingle();
  if (!f) notFound();
  const kind = isKind(f.kind) ? f.kind : "idea";
  const t = storedTriage(f.triage, kind);
  const { data: dup } = f.duplicate_of
    ? await supabase.from("feedback").select("id, message, triage, kind").eq("id", f.duplicate_of).maybeSingle()
    : { data: null };
  const dupTitle = dup ? (storedTriage(dup.triage, isKind(dup.kind) ? dup.kind : "idea")?.title ?? String(dup.message).slice(0, 80)) : null;
  const reviewed = f.status !== "new" && f.status !== "triaged";
  const decision = reviewed ? f.status : (t ? DEFAULT_DECISION[t.recommendation] : "approved");
  const replyDraft = f.reply ?? [t?.suggested_reply, ...(t?.questions.length ? ["", ...t.questions.map((q) => `- ${q}`)] : [])].filter((x) => x !== undefined).join("\n");

  return (
    <>
      <p className="mb-2 text-sm"><Link href="/admin/feedback" className="text-brand-700 hover:underline">← Review queue</Link></p>
      <PageHeader
        title={t?.title ?? `${KINDS[kind]} from ${f.email ?? "a user"}`}
        description={`${KINDS[t?.kind ?? kind]} · sent ${shortDate(f.created_at)} · ${isStatus(f.status) ? STATUSES[f.status] : f.status}`}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Claude's review">
            {t ? (
              <div className="space-y-4 text-sm">
                <div className="flex flex-wrap gap-2">
                  <Badge tone={priorityTone(t.priority)}>{PRIORITIES[t.priority]} priority</Badge>
                  <Badge>Effort: {EFFORTS[t.effort]}</Badge>
                  <Badge>{t.area}</Badge>
                  {t.spam && <Badge tone="red">Looks like spam</Badge>}
                </div>
                <p>{t.summary}</p>
                <div>
                  <div className="font-medium">Recommends: {RECOMMENDATIONS[t.recommendation]}</div>
                  <p className="text-zinc-600 dark:text-zinc-400">{t.rationale}</p>
                </div>
                {t.steps_to_reproduce && (
                  <div>
                    <div className="font-medium">Steps to reproduce</div>
                    <p className="whitespace-pre-line text-zinc-600 dark:text-zinc-400">{t.steps_to_reproduce}</p>
                  </div>
                )}
                {!!t.questions.length && (
                  <div>
                    <div className="font-medium">Open questions for the submitter</div>
                    <ul className="list-disc pl-5 text-zinc-600 dark:text-zinc-400">{t.questions.map((q) => <li key={q}>{q}</li>)}</ul>
                  </div>
                )}
                {dup && (
                  <p>Likely a duplicate of <Link href={`/admin/feedback/${dup.id}`} className="text-brand-700 hover:underline">{dupTitle}</Link>.</p>
                )}
              </div>
            ) : (
              <p className="text-sm text-zinc-500">
                {f.triage_error ? `Claude couldn't review this yet: ${f.triage_error}` : "Claude is still reviewing this. Refresh in a minute."}
              </p>
            )}
            <div className="mt-4 border-t border-line pt-3 dark:border-zinc-800">
              <ActionForm action={retriageFeedback} submitLabel={t ? "Ask Claude to review again" : "Ask Claude to review now"} className="space-y-2">
                <input type="hidden" name="id" value={f.id} />
              </ActionForm>
            </div>
          </Card>
          <Card title="What they wrote">
            <p className="whitespace-pre-line text-sm">{f.message}</p>
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Your decision">
            <ActionForm action={reviewFeedback} submitLabel="Save decision">
              <input type="hidden" name="id" value={f.id} />
              <Field label="Decision">
                <Select name="status" defaultValue={decision}>
                  {DECISIONS.map((d) => <option key={d} value={d}>{STATUSES[d]}</option>)}
                </Select>
              </Field>
              <Field label="Duplicate of (item id)" hint="Only used when the decision is Duplicate.">
                <Input name="duplicate_of" defaultValue={f.duplicate_of ?? ""} placeholder="Item id" />
              </Field>
              <Field label="Private note" hint="Only staff see this.">
                <Textarea name="staff_note" rows={3} maxLength={5000} defaultValue={f.staff_note ?? ""} />
              </Field>
              <Field label="Reply to the submitter" hint="Shown on their feedback page. Claude drafted this; edit freely.">
                <Textarea name="reply" rows={5} maxLength={5000} defaultValue={replyDraft} />
              </Field>
              {f.email && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="notify" /> Also email the reply to {f.email}
                </label>
              )}
            </ActionForm>
            {f.reviewed_at && <p className="mt-3 text-xs text-zinc-500">Last decided {shortDate(f.reviewed_at)}{f.replied_at ? `, emailed ${shortDate(f.replied_at)}` : ""}.</p>}
          </Card>
          <Card title="Details">
            <dl className="space-y-2 text-sm">
              <Detail label="From">{f.email ?? "—"}</Detail>
              <Detail label="Page">{f.page ?? "—"}</Detail>
              <Detail label="Browser"><span className="break-all text-xs">{f.user_agent ?? "—"}</span></Detail>
              <Detail label="Item id"><span className="break-all text-xs">{f.id}</span></Detail>
              {f.triaged_at && <Detail label="Claude reviewed">{shortDate(f.triaged_at)}</Detail>}
            </dl>
          </Card>
        </div>
      </div>
    </>
  );
}
