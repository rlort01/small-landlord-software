import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { SignaturesList } from "@/components/signatures";
import { Badge, Card, Field, Input, PageHeader, Textarea } from "@/components/ui";
import { ownerSign, saveDraft, sendForSignature, voidDocument } from "@/lib/actions/esign";
import { requireWorkspace } from "@/lib/auth";
import { shortDate } from "@/lib/format";

export default function LeaseDocumentPage({ params }: PageProps<"/app/leases/[id]/documents/[docId]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Doc params={params} />
    </Suspense>
  );
}

async function Doc({ params }: { params: PageProps<"/app/leases/[id]/documents/[docId]">["params"] }) {
  const { id, docId } = await params;
  const { supabase, workspace } = await requireWorkspace();
  const { data: doc } = await supabase.from("lease_documents")
    .select("id, lease_id, title, body, body_sha256, status, sent_at, completed_at, created_at").eq("id", docId).eq("lease_id", id).maybeSingle();
  if (!doc) notFound();
  const [{ data: sigs }, { data: lts }] = await Promise.all([
    supabase.from("lease_signatures").select("id, signer_kind, tenant_id, signed_name, signed_at, ip_address").eq("document_id", docId).order("signed_at"),
    supabase.from("lease_tenants").select("tenants(id, first_name, last_name, user_id)").eq("lease_id", id),
  ]);
  const tenants = ((lts ?? []) as unknown as { tenants: { id: string; first_name: string; last_name: string; user_id: string | null } }[]).map((x) => x.tenants);
  const signedIds = new Set((sigs ?? []).map((s) => s.tenant_id));
  const ownerSigned = (sigs ?? []).some((s) => s.signer_kind === "owner");
  const tone = doc.status === "signed" ? "green" : doc.status === "sent" ? "amber" : "zinc";

  return (
    <>
      <PageHeader title={doc.title}
        description={`Created ${shortDate(doc.created_at, workspace.time_zone)}${doc.sent_at ? ` · sent ${shortDate(doc.sent_at, workspace.time_zone)}` : ""}${doc.completed_at ? ` · completed ${shortDate(doc.completed_at, workspace.time_zone)}` : ""}`}
        action={<div className="flex items-center gap-4"><Badge tone={tone}>{doc.status}</Badge><Link className="text-sm text-brand-700 hover:underline" href={`/app/leases/${id}`}>Back to lease</Link></div>} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          {doc.status === "draft" ? (
            <ActionForm action={saveDraft} submitLabel="Save draft">
              <input type="hidden" name="id" value={doc.id} />
              <Field label="Title"><Input name="title" required maxLength={200} defaultValue={doc.title} /></Field>
              <Field label="Document text" hint="Edit freely while it's a draft. Once sent, the text is locked and fingerprinted.">
                <Textarea name="body" required rows={28} defaultValue={doc.body} />
              </Field>
            </ActionForm>
          ) : (
            <>
              <pre className="whitespace-pre-wrap font-sans text-sm leading-6">{doc.body}</pre>
              <p className="mt-4 text-xs text-zinc-400">Fingerprint (SHA-256): {doc.body_sha256}</p>
            </>
          )}
        </Card>
        <div className="space-y-6">
          <Card title="Signers">
            <ul className="space-y-2 text-sm">
              <li className="flex justify-between"><span>You (landlord)</span><Badge tone={ownerSigned ? "green" : "zinc"}>{ownerSigned ? "Signed" : "Waiting"}</Badge></li>
              {tenants.map((t) => (
                <li key={t.id} className="flex justify-between">
                  <span>{t.first_name} {t.last_name}{!t.user_id && <span className="block text-xs text-amber-700">No portal account yet; invite them from their profile</span>}</span>
                  <Badge tone={signedIds.has(t.id) ? "green" : "zinc"}>{signedIds.has(t.id) ? "Signed" : "Waiting"}</Badge>
                </li>
              ))}
            </ul>
          </Card>
          {doc.status === "draft" && (
            <Card title="Send for signature">
              <ActionForm action={sendForSignature} submitLabel="Send to tenants">
                <input type="hidden" name="id" value={doc.id} />
                <p className="text-sm text-zinc-600">Tenants sign in their portal. Save any edits first: sending locks the text.</p>
              </ActionForm>
            </Card>
          )}
          {doc.status === "sent" && !ownerSigned && (
            <Card title="Sign as landlord">
              <ActionForm action={ownerSign} submitLabel="Sign">
                <input type="hidden" name="document_id" value={doc.id} />
                <Field label="Your full name"><Input name="signed_name" required maxLength={120} /></Field>
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="consent" className="mt-1" /> I agree to sign electronically; my typed name is my signature.</label>
              </ActionForm>
            </Card>
          )}
          {(doc.status === "draft" || doc.status === "sent") && (
            <Card title="Void">
              <ActionForm action={voidDocument} submitLabel="Void document">
                <input type="hidden" name="id" value={doc.id} />
                <p className="text-sm text-zinc-600">Cancels this document. Signatures already collected stay in the record.</p>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
      <div className="mt-6"><SignaturesList signatures={sigs ?? []} /></div>
    </>
  );
}
