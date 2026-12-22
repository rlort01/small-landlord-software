import "server-only";
import { createHash } from "node:crypto";
import { appUrl, sendEmail } from "@/lib/integrations/email";
import { createAdminClient } from "@/lib/supabase/admin";

/** Ids, amounts and dates differ each time an error happens. Without them, repeats count as one. */
function normalize(message: string): string {
  return message.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "<id>").replace(/\b(\w{2,8})_[A-Za-z0-9]{8,}\b/g, "$1_<id>").replace(/\d+/g, "#").slice(0, 300);
}

/**
 * Logs a server error and emails FEEDBACK_TO about it: the first time, then at
 * most once a day while it keeps happening. Never throws. The email leaves out
 * the message itself when it could hold someone's details; the log has it all.
 */
export async function reportError(where: string, message: string): Promise<void> {
  console.error(`${where} failed:`, message);
  try {
    if (!process.env.SUPABASE_SECRET_KEY || process.env.NODE_ENV !== "production") return;
    const summary = normalize(message).replace(/\S+@\S+/g, "<email>");
    const fingerprint = createHash("sha256").update(`${where}|${summary}`).digest("hex").slice(0, 32);
    const { data: alert, error } = await createAdminClient().rpc("record_app_error", { p_fingerprint: fingerprint, p_message: summary, p_path: where.slice(0, 200) });
    if (error) {
      console.error("error alert not recorded:", error.message);
      return;
    }
    const to = process.env.FEEDBACK_TO;
    if (alert && to) {
      await sendEmail(to, `SkipPM error: ${where}`.slice(0, 150), [
        `Something failed on ${appUrl()}.`, "", `Where: ${where}`, `What: ${summary}`, "",
        "The full details are in the Vercel project's logs. If this keeps happening, you'll get at most one email a day about it.",
      ].join("\n"));
    }
  } catch (e) {
    console.error("error alert failed:", e instanceof Error ? e.message : e);
  }
}
