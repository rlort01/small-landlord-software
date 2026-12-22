/** Email and text message choices, shared by the settings form and the daily jobs. */

export const EMAIL_MODES = {
  daily: "One email a day with everything new",
  each: "A separate email for each notification, once a day",
  off: "No emails. I'll check SkipPM",
} as const;
export type EmailMode = keyof typeof EMAIL_MODES;

export function isEmailMode(v: string | null): v is EmailMode {
  return v !== null && Object.hasOwn(EMAIL_MODES, v);
}

/** The notifications worth a text: rent coming due, rent that's late, and autopay that didn't work. */
export const TEXT_KINDS = ["rent_due", "rent_late", "autopay_failed"];

/** What someone agrees to when they turn texts on. US carriers require each of these points. */
export const SMS_CONSENT =
  "I agree to get text messages from SkipPM about rent reminders, late rent and autopay at this number. A few messages a month; message and data rates may apply. "
  + "Reply STOP to end them or HELP for help. Texts are optional and never a condition of renting.";

/** A US mobile number as +1 and ten digits, or null if it isn't one. */
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  // Area codes and exchanges never start with 0 or 1.
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(digits) ? `+1${digits}` : null;
}

export interface EmailItem { title: string; body: string | null; link: string | null }

/** Several notifications as one email. A single one keeps its own title as the subject. */
export function digest(items: EmailItem[], baseUrl: string): { subject: string; text: string } {
  const settings = items.some((i) => i.link?.startsWith("/portal")) ? "/portal/notifications" : "/app/settings";
  const lines = items.map((i) => [i.title, i.body, i.link && `${baseUrl}${i.link}`].filter(Boolean).join("\n"));
  return {
    subject: items.length === 1 ? items[0].title : `${items.length} updates from SkipPM`,
    text: `${lines.join("\n\n")}\n\n--\nChange which emails you get: ${baseUrl}${settings}`,
  };
}
