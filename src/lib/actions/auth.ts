"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { type ActionState, handle, requiredText, text, FormError } from "@/lib/forms";
import { TERMS_VERSION } from "@/lib/legal";

function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/app";
}

export async function signIn(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const email = requiredText(form, "email");
    const password = requiredText(form, "password");
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw new FormError("That email and password don't match.");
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
        // Record which terms this person accepted, and when.
        data: { terms_version: TERMS_VERSION, terms_accepted_at: new Date().toISOString() },
      },
    });
    if (error) throw new FormError(error.message);
    if (data.session) redirect(next);
    return { ok: "Check your email for a link to confirm your account." };
  });
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
