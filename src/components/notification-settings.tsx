import type { SupabaseClient } from "@supabase/supabase-js";
import { ActionForm } from "@/components/action-form";
import { Card, Field, Input } from "@/components/ui";
import { saveNotificationSettings } from "@/lib/actions/settings";
import { smsEnabled } from "@/lib/integrations/sms";
import { EMAIL_MODES, SMS_CONSENT } from "@/lib/notification-settings";

/** Email and text choices for the signed-in person. Owners and tenants share it. */
export async function NotificationSettings({ supabase, userId }: { supabase: SupabaseClient; userId: string }) {
  const { data } = await supabase.from("notification_settings").select("email_mode, sms_phone, sms_opt_in_at").eq("user_id", userId).maybeSingle();
  return (
    <Card title="Emails and texts">
      <ActionForm action={saveNotificationSettings} submitLabel="Save">
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Email me about new notifications</legend>
          {Object.entries(EMAIL_MODES).map(([value, label]) => (
            <label key={value} className="flex items-center gap-2 text-sm">
              <input type="radio" name="email_mode" value={value} defaultChecked={(data?.email_mode ?? "daily") === value} /> {label}
            </label>
          ))}
        </fieldset>
        {smsEnabled() && (
          <>
            <Field label="Mobile number for texts" hint="Optional. US numbers only.">
              <Input name="sms_phone" type="tel" autoComplete="tel" maxLength={30} defaultValue={data?.sms_phone ?? ""} />
            </Field>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="sms_consent" className="mt-1" defaultChecked={!!data?.sms_opt_in_at} /> <span>{SMS_CONSENT}</span>
            </label>
          </>
        )}
      </ActionForm>
      <p className="mt-3 text-xs text-zinc-500">Payment receipts and account emails such as password resets are always sent.</p>
    </Card>
  );
}
