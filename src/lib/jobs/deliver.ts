import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appUrl, sendEmail } from "@/lib/integrations/email";
import { sendSms, smsEnabled } from "@/lib/integrations/sms";
import { type EmailMode, TEXT_KINDS, digest } from "@/lib/notification-settings";
import { readAll } from "@/lib/read-all";

/** Notifications older than this are never sent, so turning email on doesn't send a backlog. */
const WINDOW_MS = 2 * 86_400_000;

interface Pending { id: string; user_id: string; title: string; body: string | null; link: string | null }
interface Settings { user_id: string; email_mode: EmailMode; sms_phone: string | null; sms_opt_in_at: string | null }

export interface DeliveryResult { sent: number; errors: string[] }

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Emails unread notifications the way each person chose: one email a day, one each, or none. */
export async function deliverEmails(db: SupabaseClient, now = new Date()): Promise<DeliveryResult> {
  const result: DeliveryResult = { sent: 0, errors: [] };
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) return result;
  const [pending, settings] = await Promise.all([
    readAll<Pending>((a, b) => db.from("notifications").select("id, user_id, title, body, link").is("emailed_at", null).is("read_at", null)
      .gte("created_at", new Date(now.getTime() - WINDOW_MS).toISOString()).order("created_at").order("id").range(a, b)),
    readAll<Settings>((a, b) => db.from("notification_settings").select("user_id, email_mode").order("user_id").range(a, b)),
  ]);
  const mode = new Map(settings.map((s) => [s.user_id, s.email_mode]));
  for (const [userId, items] of Map.groupBy(pending, (n) => n.user_id)) {
    const choice = mode.get(userId) ?? "daily";
    if (choice === "off") continue;
    // One person's email failing never stops the rest.
    try {
      const { data, error } = await db.auth.admin.getUserById(userId);
      if (error) throw new Error(error.message);
      if (!data.user?.email) continue;
      for (const batch of choice === "each" ? items.map((i) => [i]) : [items]) {
        const { subject, text } = digest(batch, appUrl());
        await sendEmail(data.user.email, subject, text);
        const { error: markError } = await db.from("notifications").update({ emailed_at: now.toISOString() }).in("id", batch.map((i) => i.id));
        if (markError) throw new Error(markError.message);
        result.sent++;
      }
    } catch (e) {
      result.errors.push(message(e));
    }
  }
  return result;
}

/** Texts rent and autopay notifications to people who turned texts on. */
export async function deliverTexts(db: SupabaseClient, now = new Date()): Promise<DeliveryResult> {
  const result: DeliveryResult = { sent: 0, errors: [] };
  if (!smsEnabled()) return result;
  const people = await readAll<Settings>((a, b) => db.from("notification_settings").select("user_id, sms_phone, sms_opt_in_at")
    .not("sms_opt_in_at", "is", null).order("user_id").range(a, b));
  for (const p of people) {
    try {
      const { data, error } = await db.from("notifications").select("id, title, link").eq("user_id", p.user_id).in("kind", TEXT_KINDS)
        .is("texted_at", null).is("read_at", null)
        // Nothing from before they agreed.
        .gte("created_at", new Date(Math.max(now.getTime() - WINDOW_MS, Date.parse(p.sms_opt_in_at!))).toISOString()).order("created_at");
      if (error) throw new Error(error.message);
      for (const n of data ?? []) {
        if (await sendSms(p.sms_phone!, `SkipPM: ${n.title}. ${appUrl()}${n.link ?? ""} Reply STOP to end texts.`) === "unsubscribed") {
          const { error: offError } = await db.from("notification_settings").update({ sms_opt_in_at: null }).eq("user_id", p.user_id);
          if (offError) throw new Error(offError.message);
          break;
        }
        const { error: markError } = await db.from("notifications").update({ texted_at: now.toISOString() }).eq("id", n.id);
        if (markError) throw new Error(markError.message);
        result.sent++;
      }
    } catch (e) {
      result.errors.push(message(e));
    }
  }
  return result;
}
