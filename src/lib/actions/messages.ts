"use server";

import { revalidatePath } from "next/cache";
import { requireTenant, requireWorkspace } from "@/lib/auth";
import { type ActionState, FormError, handle, requiredText, uuid } from "@/lib/forms";

export async function sendOwnerMessage(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const tenantId = uuid(form, "tenant_id", { required: true })!;
    const body = requiredText(form, "body", 5000);
    const { error } = await supabase.from("messages").insert({ workspace_id: workspace.id, tenant_id: tenantId, sender: "owner", body });
    if (error) throw error;
    revalidatePath(`/app/tenants/${tenantId}`);
    revalidatePath("/app/messages");
    return { ok: "Sent." };
  });
}

export async function sendTenantMessage(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, tenants } = await requireTenant();
    const tenantId = uuid(form, "tenant_id", { required: true })!;
    const t = tenants.find((x) => x.id === tenantId);
    if (!t) throw new FormError("Choose who to message");
    const body = requiredText(form, "body", 5000);
    const { error } = await supabase.from("messages").insert({ workspace_id: t.workspace_id, tenant_id: t.id, sender: "tenant", body });
    if (error) throw error;
    revalidatePath("/portal/messages");
    return { ok: "Sent." };
  });
}
