import { notFound } from "next/navigation";
import { Suspense } from "react";
import { SkipLogo } from "@/components/brand";
import { ApplicationUploader } from "@/components/application-uploader";
import { Card } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Your rental application", robots: { index: false } };

const MESSAGES: Record<string, string> = {
  submitted: "Your application is with the owner for review.",
  info_requested: "The owner asked for more information.",
  approved: "Your application was approved. The owner will contact you about next steps.",
  denied: "The owner has made a decision. Check your email for details.",
  withdrawn: "This application was withdrawn.",
};

export default function StatusPage({ params, searchParams }: PageProps<"/apply/status/[id]">) {
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10 sm:px-6">
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <Status params={params} searchParams={searchParams} />
      </Suspense>
      <p className="mt-10 flex items-center justify-center gap-2 text-xs text-zinc-500">Powered by <SkipLogo size={14} /></p>
    </main>
  );
}

async function Status({ params, searchParams }: Pick<PageProps<"/apply/status/[id]">, "params" | "searchParams">) {
  const { id } = await params;
  const { k } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id) || typeof k !== "string" || !/^[0-9a-f]{64}$/.test(k)) notFound();
  const supabase = await createClient();
  const { data } = await supabase.rpc("application_status", { p_id: id, p_key: k });
  const s = (data as { first_name: string; status: string; info_request: string | null; property_name: string; unit_label: string | null;
    workspace_id: string; document_count: number; can_upload: boolean }[] | null)?.[0];
  if (!s) notFound();
  return (
    <div className="space-y-6">
      <header>
        <p className="text-sm text-zinc-500">Rental application · {s.property_name}{s.unit_label ? ` · ${s.unit_label}` : ""}</p>
        <h1 className="font-display text-2xl font-extrabold text-brand-900 dark:text-white">Thanks, {s.first_name}</h1>
        <p className="mt-2 text-sm">{MESSAGES[s.status] ?? ""}</p>
      </header>
      {s.status === "info_requested" && s.info_request && (
        <Card title="Message from the owner"><p className="whitespace-pre-wrap text-sm">{s.info_request}</p></Card>
      )}
      {s.can_upload && (
        <Card title="Upload documents">
          <p className="mb-3 text-sm text-zinc-500">{s.document_count ? `${s.document_count} document(s) received so far.` : "No documents yet."}</p>
          <ApplicationUploader workspaceId={s.workspace_id} applicationId={id} accessKey={k} />
        </Card>
      )}
      <p className="text-xs text-zinc-500">Bookmark this page. Anyone with this link can see your application status, so keep it private.
        If the owner orders a screening report, TransUnion will email you to verify your identity.</p>
    </div>
  );
}
