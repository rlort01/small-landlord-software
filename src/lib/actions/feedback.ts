"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireStaff } from "@/lib/auth";
import { type ActionState, FormError, handle, requiredText, text, uuid } from "@/lib/forms";
import { DECISIONS, KINDS, isKind } from "@/lib/feedback";
import { triageFeedback } from "@/lib/feedback-triage";
import { appUrl, sendEmail } from "@/lib/integrations/email";
import { PRODUCT_NAME } from "@/lib/config";

/**
 * Stores a bug report or feature request, then has Claude triage it in the
 * background so it lands in the staff review queue (/admin/feedback).
 */
export async function sendFeedback(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new FormError("Please sign in again to send feedback.");
    const kindRaw = text(form, "kind", { max: 20 });
    const kind = isKind(kindRaw) ? kindRaw : "idea";
    const message = requiredText(form, "message", 5000);
    const page = text(form, "page", { max: 500 });
    const userAgent = (await headers()).get("user-agent")?.slice(0, 500) ?? null;
    const id = crypto.randomUUID();

    const { error } = await supabase.from("feedback").insert({ id, kind, message, page, user_agent: userAgent, email: user.email ?? null });
    if (error) {
      console.error("feedback insert failed", error.message);
      throw new FormError("We couldn't save that just now. Please try again in a minute.");
    }

    // Claude's review runs after the response; the daily job retries anything this misses.
    if (process.env.SUPABASE_SECRET_KEY) {
      after(async () => {
        try {
          await triageFeedback(createAdminClient(), id);
        } catch (e) {
          console.error("feedback triage failed", e);
        }
      });
    }
    revalidatePath("/feedback");
    return { ok: kind === "bug"
      ? "Thanks! Your report reached the SkipPM team. You can follow it below."
      : "Thanks! Your note reached the SkipPM team. You can follow it below." };
  });
}

/** Staff: records a decision on an item, and optionally emails the reply to the submitter. */
export async function reviewFeedback(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, user } = await requireStaff();
    const id = uuid(form, "id", { required: true })!;
    const status = text(form, "status", { required: true, max: 20 });
    if (!(DECISIONS as readonly string[]).includes(status ?? "")) throw new FormError("Choose a decision");
    const staffNote = text(form, "staff_note", { max: 5000 });
    const reply = text(form, "reply", { max: 5000 });
    const duplicateOf = status === "duplicate" ? uuid(form, "duplicate_of") : null;
    if (duplicateOf === id) throw new FormError("An item can't be a duplicate of itself");
    const notify = form.get("notify") === "on";
    if (notify && !reply) throw new FormError("Write a reply to email the submitter");

    const { data: item, error: readErr } = await supabase.from("feedback").select("email, kind, message").eq("id", id).maybeSingle();
    if (readErr || !item) throw new FormError("That item wasn't found");

    const now = new Date().toISOString();
    const { error } = await supabase.from("feedback").update({
      status, staff_note: staffNote, reply, duplicate_of: duplicateOf, reviewed_at: now, reviewed_by: user.id,
    }).eq("id", id);
    if (error) throw new Error(error.message);

    let emailed = false;
    if (notify && reply && item.email) {
      const kind = isKind(item.kind) ? KINDS[item.kind].toLowerCase() : "feedback";
      emailed = await sendEmail(item.email, `About your ${PRODUCT_NAME} ${kind}`,
        `${reply}\n\nYou wrote:\n> ${String(item.message).slice(0, 1000).replace(/\n/g, "\n> ")}\n\nSee all your submissions: ${appUrl()}/feedback`)
        .catch(() => false);
      if (emailed) await supabase.from("feedback").update({ replied_at: now }).eq("id", id);
    }
    revalidatePath("/admin/feedback");
    revalidatePath(`/admin/feedback/${id}`);
    return { ok: notify ? (emailed ? "Saved and emailed the submitter." : "Saved, but the email didn't send.") : "Saved." };
  });
}

/** Staff: asks Claude to triage an item again (e.g. after it failed or the message was unclear). */
export async function retriageFeedback(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    await requireStaff();
    const id = uuid(form, "id", { required: true })!;
    if (!process.env.SUPABASE_SECRET_KEY) throw new FormError("Claude's review needs SUPABASE_SECRET_KEY on this deployment.");
    const t = await triageFeedback(createAdminClient(), id, { force: true });
    revalidatePath(`/admin/feedback/${id}`);
    revalidatePath("/admin/feedback");
    return t ? { ok: "Claude reviewed it again." } : { error: "Claude couldn't review it. The error is shown on the page." };
  });
}
