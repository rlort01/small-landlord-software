import { FormError } from "./forms";

/** Name of the hidden field the Turnstile widget adds to its form. */
export const CAPTCHA_FIELD = "cf-turnstile-response";

/** The token the visitor's browser got from Cloudflare Turnstile, if any. */
export function captchaToken(form: FormData): string | undefined {
  const v = form.get(CAPTCHA_FIELD);
  return typeof v === "string" && v ? v : undefined;
}

/**
 * Checks a Turnstile token with Cloudflare for forms we handle ourselves
 * (Supabase Auth checks its own). Does nothing until TURNSTILE_SECRET_KEY is set.
 */
export async function verifyCaptcha(form: FormData, ip?: string | null): Promise<void> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return;
  const token = captchaToken(form);
  if (!token) throw new FormError("Please complete the security check and try again.");
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set("remoteip", ip);
  let ok = false;
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    ok = Boolean(((await res.json()) as { success?: boolean }).success);
  } catch (e) {
    console.error("turnstile verify failed", e);
    throw new FormError("We couldn't run the security check. Please try again in a minute.");
  }
  if (!ok) throw new FormError("The security check failed. Please try again.");
}

/** The visitor's IP as Vercel reports it, for Cloudflare's check. */
export function clientIp(h: Headers): string | null {
  return (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || null;
}
