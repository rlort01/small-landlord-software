import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { Card } from "@/components/ui";
import { acceptOwnerDocsTerms } from "@/lib/actions/esign";
import { OWNER_DOCS_ACK_POINTS } from "@/lib/legal";

/** Shown in place of templates and the AI writer until the person accepts responsibility for their documents. */
export function OwnerDocsAckCard() {
  return (
    <Card title="Before you write documents: you're on your own">
      <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
        SkipPM gives you a place to keep your own leases, notices and letters, and Skip can help you write them. We don&apos;t provide
        sample documents and we don&apos;t check yours. Please read and accept the following once:
      </p>
      <ul className="mb-4 list-disc space-y-2 pl-5 text-sm">
        {OWNER_DOCS_ACK_POINTS.map((p) => <li key={p}>{p}</li>)}
      </ul>
      <ActionForm action={acceptOwnerDocsTerms} submitLabel="Accept and continue">
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="accept" required className="mt-0.5" />
          <span>I have read and agree to the above and the <Link href="/terms" className="text-brand-700 underline" target="_blank">Terms of Use</Link>. I understand my acceptance is recorded with the date and time.</span>
        </label>
      </ActionForm>
    </Card>
  );
}

/** The standing reminder shown on every templates and documents screen. */
export function OwnerDocsReminder() {
  return (
    <p className="mb-6 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
      Your templates and documents are yours alone. SkipPM and Skip don&apos;t give legal advice and don&apos;t check them for
      your state or city. Have a landlord-tenant attorney review anything you&apos;re unsure about.
    </p>
  );
}
