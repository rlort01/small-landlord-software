import "server-only";

/**
 * Text messages through Twilio. Off until all three settings are present. US
 * carriers also need the brand and campaign registered with Twilio first (see
 * RUNBOOK). Twilio answers STOP and HELP itself.
 */
export const smsEnabled = () =>
  Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_MESSAGING_SERVICE_SID);

/** Twilio's code for a number that replied STOP. */
const UNSUBSCRIBED = 21610;

export async function sendSms(to: string, body: string): Promise<"sent" | "unsubscribed"> {
  const sid = process.env.TWILIO_ACCOUNT_SID!;
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64")}` },
    body: new URLSearchParams({ To: to, MessagingServiceSid: process.env.TWILIO_MESSAGING_SERVICE_SID!, Body: body }),
  });
  if (res.ok) return "sent";
  const error = (await res.json().catch(() => null)) as { code?: number } | null;
  if (error?.code === UNSUBSCRIBED) return "unsubscribed";
  throw new Error(`Text failed (${res.status}${error?.code ? `, Twilio ${error.code}` : ""})`);
}
