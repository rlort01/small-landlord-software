"use server";

import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { type ActionState, FormError, handle, requiredText, text } from "@/lib/forms";
import { sendEmail } from "@/lib/integrations/email";

const KINDS = ["bug", "idea", "question", "praise"] as const;

/** Stores a tester's feedback and, when FEEDBACK_TO is set, emails it to the team. */
export async function sendFeedback(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new FormError("Please sign in again to send feedback.");
    const kindRaw = text(form, "kind", { max: 20 }) ?? "idea";
    const kind = (KINDS as readonly string[]).includes(kindRaw) ? kindRaw : "idea";
    const message = requiredText(form, "message", 5000);
    const page = text(form, "page", { max: 500 });
    const userAgent = (await headers()).get("user-agent")?.slice(0, 500) ?? null;

    const { error } = await supabase.from("feedback").insert({ kind, message, page, user_agent: userAgent, email: user.email ?? null });
    if (error) {
      console.error("feedback insert failed", error.message);
      throw new FormError("We couldn't save that just now. Please try again in a minute.");
    }

    const to = process.env.FEEDBACK_TO;
    if (to) {
      await sendEmail(to, `SkipPM feedback (${kind}) from ${user.email ?? "a tester"}`,
        `${message}\n\nPage: ${page ?? "n/a"}\nFrom: ${user.email ?? user.id}\nBrowser: ${userAgent ?? "n/a"}`)
        .catch((e) => console.error("feedback email failed", e));
    }
    return { ok: "Thanks! Your feedback reached the SkipPM team." };
  });
}
