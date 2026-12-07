import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { SignaturesList } from "@/components/signatures";
import { Card, Field, Input, PageHeader } from "@/components/ui";
import { tenantSign } from "@/lib/actions/portal";
import { requireTenant } from "@/lib/auth";

export default function PortalDocument({ params }: PageProps<"/portal/documents/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Doc params={params} />
    </Suspense>
  );
}

async function Doc({ params }: { params: PageProps<"/portal/documents/[id]">["params"] }) {
  const { id } = await params;
  const { supabase, tenants } = await requireTenant();
  const { data: doc } = await supabase.from("lease_documents").select("id, title, body, body_sha256, status, sent_at, completed_at").eq("id", id).maybeSingle();
  if (!doc) notFound();
  const { data: sigs } = await supabase.from("lease_signatures").select("id, signer_kind, tenant_id, signed_name, signed_at, ip_address").eq("document_id", id).order("signed_at");
  const mine = new Set(tenants.map((t) => t.id));
  const iSigned = (sigs ?? []).some((s) => s.tenant_id && mine.has(s.tenant_id));
  return (
    <>
      <PageHeader title={doc.title} description={doc.status === "signed" ? "Signed by everyone." : doc.status === "void" ? "This document was voided." : "Review the document, then sign at the bottom."} />
      <Card className="mb-6">
        <pre className="whitespace-pre-wrap font-sans text-sm leading-6">{doc.body}</pre>
        <p className="mt-4 text-xs text-zinc-400">Document fingerprint (SHA-256): {doc.body_sha256}</p>
      </Card>
      <SignaturesList signatures={sigs ?? []} />
      {doc.status === "sent" && !iSigned && (
        <Card title="Sign" className="mt-6 max-w-lg">
          <ActionForm action={tenantSign} submitLabel="Sign document">
            <input type="hidden" name="document_id" value={doc.id} />
            <Field label="Type your full legal name"><Input name="signed_name" required maxLength={120} defaultValue={`${tenants[0].first_name} ${tenants[0].last_name}`} /></Field>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="consent" className="mt-1" />
              <span>I agree to sign electronically. My typed name is my signature, and I have read this document.</span>
            </label>
          </ActionForm>
        </Card>
      )}
    </>
  );
}
