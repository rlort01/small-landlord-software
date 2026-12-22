"use server";

import { revalidatePath } from "next/cache";
import { isWorkspaceOwner, requireUser, requireWorkspace } from "@/lib/auth";
import { type ActionState, FormError, handle, requiredText, text } from "@/lib/forms";
import { TIME_ZONES } from "@/lib/format";
import { smsEnabled } from "@/lib/integrations/sms";
import { isEmailMode, normalizePhone } from "@/lib/notification-settings";

/** The account's name and time zone. Works on a lapsed account too. */
export async function saveAccountSettings(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace, user } = await requireWorkspace();
    if (!(await isWorkspaceOwner(supabase, workspace.id, user.id))) throw new FormError("Only owners can change these settings.");
    const timeZone = requiredText(form, "time_zone");
    if (!Object.hasOwn(TIME_ZONES, timeZone)) throw new FormError("Choose a time zone from the list");
    const { error } = await supabase.from("workspaces").update({ name: requiredText(form, "name", 120), time_zone: timeZone }).eq("id", workspace.id);
    if (error) throw error;
    revalidatePath("/app", "layout");
    return { ok: "Saved." };
  });
}

/** How the signed-in owner or tenant hears about new notifications. */
export async function saveNotificationSettings(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, user } = await requireUser();
    const emailMode = text(form, "email_mode");
    if (!isEmailMode(emailMode)) throw new FormError("Choose how to get emails");

    let sms = {};
    if (smsEnabled()) {
      const typed = text(form, "sms_phone", { max: 30 });
      const phone = typed ? normalizePhone(typed) : null;
      if (typed && !phone) throw new FormError("Enter a 10-digit US mobile number");
      const agreed = form.get("sms_consent") === "on";
      if (agreed && !phone) throw new FormError("Enter the mobile number to text");
      const { data: before, error } = await supabase.from("notification_settings").select("sms_phone, sms_opt_in_at").eq("user_id", user.id).maybeSingle();
      if (error) throw error;
      // Keep the first date they agreed; a new number needs a new agreement.
      const since = before?.sms_phone === phone ? before?.sms_opt_in_at : null;
      sms = { sms_phone: phone, sms_opt_in_at: agreed ? since ?? new Date().toISOString() : null };
    }
    const { error } = await supabase.from("notification_settings")
      .upsert({ user_id: user.id, email_mode: emailMode, ...sms, updated_at: new Date().toISOString() });
    if (error) throw error;
    revalidatePath("/app/settings");
    revalidatePath("/portal/notifications");
    return { ok: "Saved." };
  });
}
