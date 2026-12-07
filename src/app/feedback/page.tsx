import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { DocPage } from "@/components/doc-page";
import { Field, Select, Textarea } from "@/components/ui";
import { sendFeedback } from "@/lib/actions/feedback";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Send feedback · SkipPM" };

export default function FeedbackPage({ searchParams }: PageProps<"/feedback">) {
  return (
    <DocPage title="Send feedback" subtitle="Bugs, confusing screens, ideas, praise: it all helps.">
      <Suspense>
        <FeedbackForm searchParams={searchParams} />
      </Suspense>
    </DocPage>
  );
}

async function FeedbackForm({ searchParams }: { searchParams: PageProps<"/feedback">["searchParams"] }) {
  const { from } = await searchParams;
  const page = typeof from === "string" ? from.replace(/[\r\n]/g, " ").slice(0, 200) : "";
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/feedback${page ? `?from=${encodeURIComponent(page)}` : ""}`)}`);
  return (
    <ActionForm action={sendFeedback} submitLabel="Send feedback">
      <input type="hidden" name="page" value={page} />
      <Field label="What kind of feedback?">
        <Select name="kind" defaultValue="bug">
          <option value="bug">Something&apos;s broken</option>
          <option value="idea">Idea or missing feature</option>
          <option value="question">Question</option>
          <option value="praise">Something I liked</option>
        </Select>
      </Field>
      <Field label="Tell us more" hint={page ? `We'll note you came from ${page}.` : "What were you trying to do, and what happened?"}>
        <Textarea name="message" rows={6} maxLength={5000} required />
      </Field>
    </ActionForm>
  );
}
