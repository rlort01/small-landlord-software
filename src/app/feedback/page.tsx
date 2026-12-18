import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { DocPage, H2 } from "@/components/doc-page";
import { Badge, Field, Select, Textarea } from "@/components/ui";
import { sendFeedback } from "@/lib/actions/feedback";
import { KINDS, PUBLIC_STATUS, isKind, isStatus } from "@/lib/feedback";
import { shortDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Report a bug or request a feature · SkipPM" };

export default function FeedbackPage({ searchParams }: PageProps<"/feedback">) {
  return (
    <DocPage title="Report a bug or request a feature" subtitle="Every note is read and reviewed. You can follow what happens to it below.">
      <Suspense>
        <FeedbackForm searchParams={searchParams} />
      </Suspense>
    </DocPage>
  );
}

async function FeedbackForm({ searchParams }: { searchParams: PageProps<"/feedback">["searchParams"] }) {
  const { from, kind } = await searchParams;
  const page = typeof from === "string" ? from.replace(/[\r\n]/g, " ").slice(0, 200) : "";
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/feedback${page ? `?from=${encodeURIComponent(page)}` : ""}`)}`);
  const { data: mine } = await supabase.rpc("my_feedback");
  return (
    <>
      <ActionForm action={sendFeedback} submitLabel="Send">
        <input type="hidden" name="page" value={page} />
        <Field label="What is it?">
          <Select name="kind" defaultValue={isKind(kind) ? kind : "bug"}>
            <option value="bug">Something&apos;s broken (bug)</option>
            <option value="idea">Feature request or improvement</option>
            <option value="question">Question</option>
            <option value="praise">Something I liked</option>
          </Select>
        </Field>
        <Field label="Tell us more" hint={page ? `We'll note you came from ${page}. For a bug, what were you doing and what happened?` : "For a bug: what were you doing, what did you expect, and what happened? For a feature: what would it help you do?"}>
          <Textarea name="message" rows={6} maxLength={5000} required />
        </Field>
      </ActionForm>
      {!!mine?.length && (
        <>
          <H2>Your submissions</H2>
          <ul className="space-y-3">
            {mine.map((f: { id: string; kind: string; message: string; status: string; reply: string | null; created_at: string }) => (
              <li key={f.id} className="rounded-lg border border-line p-3 dark:border-zinc-800">
                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                  <span>{isKind(f.kind) ? KINDS[f.kind] : "Feedback"}</span>
                  <span>·</span>
                  <span>{shortDate(f.created_at.slice(0, 10))}</span>
                  <Badge tone={f.status === "done" || f.status === "approved" ? "green" : f.status === "needs_info" ? "amber" : "zinc"}>
                    {isStatus(f.status) ? PUBLIC_STATUS[f.status] : "Received"}
                  </Badge>
                </div>
                <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm">{f.message}</p>
                {f.reply && <p className="mt-2 whitespace-pre-line rounded-md bg-tan p-2 text-sm dark:bg-zinc-900"><span className="font-medium">SkipPM team: </span>{f.reply}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
