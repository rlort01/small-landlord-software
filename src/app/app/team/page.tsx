import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { SmallActionButton } from "@/components/small-action";
import { Badge, Card, Field, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { changeMemberRole, inviteTeamMember, removeMember, revokeInvite } from "@/lib/actions/team";
import { requireWorkspace } from "@/lib/auth";
import { shortDate } from "@/lib/format";
import { INVITE_ROLES, ROLE_HINT, ROLE_LABEL } from "@/lib/team";

export default function TeamPage() {
  return (
    <>
      <PageHeader title="Team" description="Give a partner, spouse, bookkeeper or helper their own login. Each person gets a role." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Team /></Suspense>
    </>
  );
}

async function Team() {
  const { supabase, workspace, user } = await requireWorkspace();
  const { data: members, error } = await supabase.rpc("workspace_member_list", { p_workspace_id: workspace.id });
  if (error) throw new Error(error.message);
  const list = (members ?? []) as { user_id: string; email: string; role: string; created_at: string }[];
  const isOwner = list.find((m) => m.user_id === user.id)?.role === "owner";
  const { data: invites } = isOwner
    ? await supabase.from("workspace_invites").select("id, email, role, created_at, expires_at, accepted_at, revoked_at")
      .eq("workspace_id", workspace.id).is("accepted_at", null).is("revoked_at", null).gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
    : { data: [] };

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-2">
        <Card title="Members">
          <Table head={["Person", "Role", "Since", ""]}>
            {list.map((m) => (
              <tr key={m.user_id}>
                <Td>{m.email}{m.user_id === user.id && <span className="ml-1 text-xs text-zinc-500">(you)</span>}</Td>
                <Td>
                  {isOwner && m.user_id !== user.id ? (
                    <ActionForm action={changeMemberRole} submitLabel="Save" className="flex items-center gap-2">
                      <input type="hidden" name="id" value={m.user_id} />
                      <Select name="role" defaultValue={m.role} aria-label="Role">
                        {["owner", ...INVITE_ROLES].map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                      </Select>
                    </ActionForm>
                  ) : <Badge tone={m.role === "owner" ? "green" : "zinc"}>{ROLE_LABEL[m.role] ?? m.role}</Badge>}
                </Td>
                <Td>{shortDate(m.created_at, workspace.time_zone)}</Td>
                <Td>{isOwner && m.user_id !== user.id && <SmallActionButton action={removeMember} id={m.user_id} label="Remove" />}</Td>
              </tr>
            ))}
          </Table>
        </Card>
        {isOwner && !!invites?.length && (
          <Card title="Pending invites">
            <ul className="space-y-2 text-sm">
              {invites.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3">
                  <span>{i.email} · {ROLE_LABEL[i.role]} <span className="text-xs text-zinc-500">· expires {shortDate(i.expires_at, workspace.time_zone)}</span></span>
                  <SmallActionButton action={revokeInvite} id={i.id} label="Cancel" />
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      <div className="space-y-6">
        {isOwner ? (
          <Card title="Invite someone">
            <ActionForm action={inviteTeamMember} submitLabel="Send invite">
              <Field label="Email"><Input name="email" type="email" required maxLength={200} /></Field>
              <Field label="Role">
                <Select name="role" defaultValue="admin">{INVITE_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select>
              </Field>
              <p className="text-xs text-zinc-500">They need to use a login that isn&apos;t already its own SkipPM account.</p>
            </ActionForm>
          </Card>
        ) : <Card><p className="text-sm text-zinc-600">Only owners can invite people or change roles.</p></Card>}
        <Card title="Roles">
          <dl className="space-y-2 text-sm">
            {Object.entries(ROLE_HINT).map(([r, h]) => <div key={r}><dt className="font-medium">{ROLE_LABEL[r]}</dt><dd className="text-zinc-600">{h}</dd></div>)}
          </dl>
        </Card>
      </div>
    </div>
  );
}
