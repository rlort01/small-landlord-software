import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { SkipLogo } from "@/components/brand";
import { Card } from "@/components/ui";
import { acceptInvite } from "@/lib/actions/team";
import { createClient } from "@/lib/supabase/server";
import { ROLE_LABEL } from "@/lib/team";

export const metadata = { title: "Team invite", robots: { index: false } };

export default function InvitePage({ params }: PageProps<"/invite/[token]">) {
  return (
    <main className="mx-auto w-full max-w-md flex-1 px-6 py-16">
      <h1 className="mb-6"><SkipLogo size={32} /></h1>
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Invite params={params} /></Suspense>
    </main>
  );
}

async function Invite({ params }: { params: PageProps<"/invite/[token]">["params"] }) {
  const { token } = await params;
  if (!/^[0-9a-f]{64}$/.test(token)) notFound();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const next = `/invite/${token}`;
  if (!user) {
    return (
      <Card title="You're invited">
        <p className="text-sm">Sign in, or create an account with the email address the invite was sent to. You&apos;ll come right back here to accept it.</p>
        <Link href={`/login?next=${encodeURIComponent(next)}`} className="mt-4 inline-flex rounded-md bg-brand-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-800">Sign in or sign up</Link>
      </Card>
    );
  }
  const { data } = await supabase.rpc("workspace_invite_info", { p_token: token });
  const info = (data as { workspace_name: string; role: string; email: string; usable: boolean }[] | null)?.[0];
  if (!info || !info.usable) return <Card title="Invite expired"><p className="text-sm">This invite is no longer valid. Ask the owner to send a new one.</p></Card>;
  return (
    <Card title={`Join ${info.workspace_name}`}>
      <ActionForm action={acceptInvite} submitLabel="Accept invite">
        <input type="hidden" name="token" value={token} />
        <p className="text-sm">You&apos;ll have <strong>{ROLE_LABEL[info.role]}</strong> access to {info.workspace_name}&apos;s rentals.</p>
        {user.email?.toLowerCase() !== info.email.toLowerCase() && (
          <p className="text-sm text-alert">This invite was sent to {info.email}, but you&apos;re signed in as {user.email}. Sign out and use that email instead.</p>
        )}
      </ActionForm>
    </Card>
  );
}
