import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/** The signed-in user, or a redirect to /login. */
export async function requireUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return { supabase, user };
}

export interface Workspace {
  id: string;
  name: string;
  plan: "starter" | "growth" | "portfolio";
}

/** The user's workspace, or a redirect to onboarding if they have none yet. */
export async function requireWorkspace() {
  const { supabase, user } = await requireUser();
  const { data, error } = await supabase
    .from("workspaces")
    .select("id, name, plan")
    .order("created_at")
    .limit(1)
    .maybeSingle<Workspace>();
  if (error) throw new Error(error.message);
  if (!data) redirect("/onboarding");
  return { supabase, user, workspace: data };
}
