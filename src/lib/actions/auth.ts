"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { type ActionState, handle, requiredText, text, FormError } from "@/lib/forms";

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
    const origin = (await headers()).get("origin") ?? "";
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: `${origin}/auth/confirm?next=/onboarding` },
    });
    if (error) throw new FormError(error.message);
    if (data.session) redirect("/onboarding");
    return { ok: "Check your email for a link to confirm your account." };
  });
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
