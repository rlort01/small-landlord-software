"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser, requireWorkspace } from "@/lib/auth";
import { type ActionState, FormError, handle, requiredText, text, uuid } from "@/lib/forms";
import { INVITE_ROLES, ROLE_LABEL } from "@/lib/team";
import { appUrl, sendEmail } from "@/lib/integrations/email";
import { PRODUCT_NAME } from "@/lib/config";

export async function inviteTeamMember(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const email = requiredText(form, "email", 200).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new FormError("Enter a valid email");
    const role = text(form, "role", { required: true, max: 20 })!;
    if (!(INVITE_ROLES as readonly string[]).includes(role)) throw new FormError("Choose a role");
    const { data, error } = await supabase.from("workspace_invites").insert({ workspace_id: workspace.id, email, role }).select("token").single();
    if (error) throw error;
    const url = `${appUrl()}/invite/${data.token}`;
    const sent = await sendEmail(email, `${workspace.name} invited you to ${PRODUCT_NAME}`,
      `Hi,\n\n${workspace.name} invited you to help manage their rentals on ${PRODUCT_NAME} as a ${ROLE_LABEL[role]}.\n\nAccept the invite (it expires in 14 days):\n${url}\n\nSign up or sign in with this email address (${email}).\n`).catch(() => false);
    revalidatePath("/app/team");
    return { ok: sent ? `Invite emailed to ${email}.` : `Email isn't set up yet. Send them this link: ${url}` };
  });
}

export async function revokeInvite(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const { error } = await supabase.from("workspace_invites").update({ revoked_at: new Date().toISOString() })
      .eq("id", uuid(form, "id", { required: true })!).is("accepted_at", null);
    if (error) throw error;
    revalidatePath("/app/team");
    return { ok: "Invite canceled." };
  });
}

export async function changeMemberRole(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace, user } = await requireWorkspace();
    const memberId = uuid(form, "id", { required: true })!;
    if (memberId === user.id) throw new FormError("You can't change your own role.");
    const role = text(form, "role", { required: true, max: 20 })!;
    if (!["owner", ...INVITE_ROLES].includes(role)) throw new FormError("Choose a role");
    const { data, error } = await supabase.from("workspace_members").update({ role })
      .eq("workspace_id", workspace.id).eq("user_id", memberId).select("user_id");
    if (error) throw error;
    if (!data?.length) throw new FormError("Only owners can change roles.");
    revalidatePath("/app/team");
    return { ok: "Role updated." };
  });
}

export async function removeMember(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace, user } = await requireWorkspace();
    const memberId = uuid(form, "id", { required: true })!;
    if (memberId === user.id) throw new FormError("You can't remove yourself.");
    const { data, error } = await supabase.from("workspace_members").delete()
      .eq("workspace_id", workspace.id).eq("user_id", memberId).select("user_id");
    if (error) throw error;
    if (!data?.length) throw new FormError("Only owners can remove team members.");
    revalidatePath("/app/team");
    return { ok: "Removed." };
  });
}

export async function acceptInvite(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireUser();
    const token = text(form, "token", { required: true, max: 64 })!;
    const { error } = await supabase.rpc("accept_workspace_invite", { p_token: token });
    if (error) {
      if (/different email|no longer valid|already has its own/.test(error.message)) throw new FormError(error.message);
      throw error;
    }
    redirect("/app");
  });
}
