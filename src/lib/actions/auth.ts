"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { type ActionState, handle, requiredText, text, FormError } from "@/lib/forms";
import { TERMS_VERSION } from "@/lib/legal";
import { captchaToken } from "@/lib/captcha";

function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/app";
}

export async function signIn(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const email = requiredText(form, "email");
    const password = requiredText(form, "password");
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithPassword({ email, password, options: { captchaToken: captchaToken(form) } });
    if (error) throw new FormError(captchaError(error.message) ?? "That email and password don't match.");
    redirect(safeNext(text(form, "next")));
  });
}

export async function signUp(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const email = requiredText(form, "email");
    const password = requiredText(form, "password");
    if (password.length < 10) throw new FormError("Use a password of at least 10 characters.");
    if (form.get("accept_terms") !== "on") throw new FormError("Please accept the Beta Terms of Use and Privacy Policy to continue.");
    const origin = (await headers()).get("origin") ?? "";
    // Tenants invited to the portal arrive with next=/portal; team members with next=/invite/<token>.
    const wanted = safeNext(text(form, "next"));
    const next = wanted.startsWith("/portal") || wanted.startsWith("/invite/") ? wanted : "/onboarding";
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: `${origin}/auth/confirm?next=${next}`,
        captchaToken: captchaToken(form),
        // Record which terms this person accepted, and when.
        data: { terms_version: TERMS_VERSION, terms_accepted_at: new Date().toISOString() },
      },
    });
    if (error) throw new FormError(captchaError(error.message) ?? error.message);
    if (data.session) redirect(next);
    return { ok: "Check your email for a link to confirm your account." };
  });
}

/** Emails a password reset link. Says the same thing whether or not the account exists. */
export async function requestPasswordReset(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const email = requiredText(form, "email");
    const origin = (await headers()).get("origin") ?? "";
    const supabase = await createClient();
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${origin}/auth/confirm?next=/reset-password`,
      captchaToken: captchaToken(form),
    });
    const captcha = error && captchaError(error.message);
    if (captcha) throw new FormError(captcha);
    if (error && /rate limit|too many/i.test(error.message)) throw new FormError("Too many requests. Please wait a few minutes and try again.");
    if (error) console.error("password reset failed", error.message);
    return { ok: "If that email has an account, a reset link is on its way. Check your inbox." };
  });
}

/** Sets a new password for the person who just opened a reset link. */
export async function updatePassword(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const password = requiredText(form, "password");
    if (password.length < 10) throw new FormError("Use a password of at least 10 characters.");
    if (password !== text(form, "confirm")) throw new FormError("The two passwords don't match.");
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new FormError("That reset link has expired. Request a new one.");
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw new FormError(/different from the old/i.test(error.message) ? "Choose a password you haven't used before." : error.message);
    redirect("/app");
  });
}

function captchaError(message: string): string | null {
  return /captcha/i.test(message) ? "The security check failed or expired. Please try again." : null;
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
