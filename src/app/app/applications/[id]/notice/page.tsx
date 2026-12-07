import Link from "next/link";
import { Suspense } from "react";
import { Card, PageHeader } from "@/components/ui";
import { buildNotice } from "@/lib/application-notice";

export default function NoticePage({ params }: PageProps<"/app/applications/[id]/notice">) {
  return (
    <>
      <PageHeader title="Applicant notice" description="Review, then print or email it from the application page. General information, not legal advice." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Notice params={params} /></Suspense>
    </>
  );
}

async function Notice({ params }: { params: PageProps<"/app/applications/[id]/notice">["params"] }) {
  const { id } = await params;
  const n = await buildNotice(id);
  return (
    <Card className="max-w-3xl">
      <pre className="whitespace-pre-wrap font-sans text-sm leading-6">{n.text}</pre>
      <p className="mt-6 text-sm print:hidden"><Link className="text-brand-700 hover:underline" href={`/app/applications/${id}`}>Back to the application</Link> · Use your browser&apos;s Print to save a PDF.</p>
    </Card>
  );
}
