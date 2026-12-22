import "server-only";
import { type BillingState, isCurrent } from "./billing";
import { FormError } from "./forms";
import type { Plan } from "./plans";
import { notFound, redirect } from "next/navigation";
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
  plan: Plan;
  /** The account's time zone; pass it to todayIso, dateTime and shortDate. */
  time_zone: string;
}

/** The user's workspace, or a redirect to onboarding if they have none yet. */
export async function requireWorkspace() {
  const { supabase, user } = await requireUser();
  const { data, error } = await supabase
    .from("workspaces")
    .select("id, name, plan, time_zone, billing_mode, subscription_status, trial_ends_at")
    .order("created_at")
    .limit(1)
    .maybeSingle<Workspace & BillingState>();
  if (error) throw new Error(error.message);
  if (!data) {
    // Tenants have no workspace of their own; send them to the portal.
    if (await isTenant(supabase)) redirect("/portal");
    redirect("/onboarding");
  }
  return { supabase, user, workspace: data };
}

/**
 * For actions that change the account's records. The database blocks viewers and
 * lapsed accounts too, but a blocked update there just changes nothing; this
 * says why.
 */
export async function requireWriter() {
  const ctx = await requireWorkspace();
  if (!isCurrent(ctx.workspace)) {
    throw new FormError(ctx.workspace.subscription_status === "trialing"
      ? "Your free trial has ended. Your records are safe; an owner can choose a plan under Billing to keep making changes."
      : "Your plan has ended. Your records are safe; an owner can choose a plan under Billing to keep making changes.");
  }
  const { data } = await ctx.supabase.from("workspace_members").select("role")
    .eq("workspace_id", ctx.workspace.id).eq("user_id", ctx.user.id).maybeSingle();
  if (data?.role === "viewer") throw new FormError("You have view-only access. Ask an owner to change your role.");
  return ctx;
}

/** Whether the signed-in user is an owner of the workspace. Billing is for owners only. */
export async function isWorkspaceOwner(supabase: Client, workspaceId: string, userId: string): Promise<boolean> {
  const { data } = await supabase.from("workspace_members").select("role")
    .eq("workspace_id", workspaceId).eq("user_id", userId).maybeSingle();
  return data?.role === "owner";
}

type Client = Awaited<ReturnType<typeof createClient>>;

/** Links tenant records with this user's confirmed email, then reports whether they have any. */
async function isTenant(supabase: Client): Promise<boolean> {
  await supabase.rpc("claim_tenant_access");
  const { count } = await supabase.from("tenants").select("id", { count: "exact", head: true });
  return (count ?? 0) > 0;
}

export interface TenantLease {
  lease_id: string;
  workspace_id: string;
  status: string;
  start_date: string;
  end_date: string | null;
  rent_cents: number;
  rent_due_day: number;
  deposit_cents: number;
  unit_label: string;
  property_name: string;
  address: string;
  owner_name: string;
  balance_due_cents: number;
  deposit_held_cents: number;
  payments_mode: "sandbox" | "live";
  time_zone: string;
}

/** The signed-in tenant's records and leases, or a redirect for anyone else. */
export async function requireTenant() {
  const { supabase, user } = await requireUser();
  await supabase.rpc("claim_tenant_access");
  const [{ data: tenants }, { data: leases, error }] = await Promise.all([
    supabase.from("tenants").select("id, workspace_id, first_name, last_name, email, phone").eq("user_id", user.id),
    supabase.rpc("my_leases"),
  ]);
  if (error) throw new Error(error.message);
  if (!tenants?.length) {
    const { count } = await supabase.from("workspaces").select("id", { count: "exact", head: true });
    redirect(count ? "/app" : "/portal/no-access");
  }
  const sorted = ((leases ?? []) as TenantLease[]).sort((a, b) =>
    (a.status === "active" ? 0 : 1) - (b.status === "active" ? 0 : 1) || b.start_date.localeCompare(a.start_date));
  return { supabase, user, tenants, leases: sorted };
}

/** A SkipPM staff member (listed in public.app_staff), or a 404 for anyone else. */
export async function requireStaff() {
  const { supabase, user } = await requireUser();
  const { data: staff } = await supabase.rpc("is_staff");
  if (staff !== true) notFound();
  return { supabase, user };
}
