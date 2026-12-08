"use server";

import { redirect } from "next/navigation";
import { requireWorkspace } from "@/lib/auth";
import { type ActionState, FormError, dollars, handle, isoDate, text, uuid } from "@/lib/forms";
import { money, shortDate } from "@/lib/format";
import { findForm } from "@/lib/leases/forms-library";
import { leaseMergeValues } from "@/lib/leases/merge";
import { renderTemplate } from "@/lib/leases/template";

/** Fills a library form from a lease and the owner's answers, saved as an editable draft document on the lease. */
export async function createFormDocument(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const f = findForm(text(form, "form_key", { required: true, max: 40 })!);
    if (!f) throw new FormError("Choose a form");
    const leaseId = uuid(form, "lease_id", { required: true })!;
    const values: Record<string, string> | null = await leaseMergeValues(supabase, leaseId);
    if (!values) throw new FormError("Choose a lease");
    for (const field of f.fields) {
      let v: string | null = null;
      if (field.type === "money") {
        const c = dollars(form, field.name, { allowZero: true });
        v = c == null ? null : money(c);
      } else if (field.type === "date") {
        const d = isoDate(form, field.name);
        v = d ? shortDate(d) : null;
      } else {
        v = text(form, field.name, { max: field.type === "textarea" ? 4000 : 300 });
      }
      if (v) values[field.name] = v;
    }
    if (!values.amount_due && f.fields.some((x) => x.name === "amount_due")) values.amount_due = values.balance_due;
    const { data: doc, error } = await supabase.from("lease_documents").insert({
      workspace_id: workspace.id, lease_id: leaseId, title: f.title, body: renderTemplate(f.body, values),
    }).select("id").single();
    if (error) throw error;
    redirect(`/app/leases/${leaseId}/documents/${doc.id}`);
  });
}
