"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireWriter } from "@/lib/auth";
import { type ActionState, FormError, dollars, handle, isoDate, requiredText, text, uuid } from "@/lib/forms";
import { todayIso } from "@/lib/format";
import { account } from "@/lib/ledger/accounts-db";
import { postEntry } from "@/lib/ledger/post";
import { billEntry, expenseEntry } from "@/lib/ledger/posting";
import { CATEGORIES, PRIORITIES, STATUSES } from "@/lib/maintenance";

function pick<T extends Record<string, string>>(value: string | null, allowed: T, fallback: keyof T): keyof T {
  if (value === null) return fallback;
  if (!(value in allowed)) throw new FormError("Choose a valid option");
  return value as keyof T;
}

function refresh(id?: string) {
  revalidatePath("/app/maintenance");
  if (id) revalidatePath(`/app/maintenance/${id}`);
  revalidatePath("/app");
}

export async function createRequest(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const unitId = uuid(form, "unit_id");
    let propertyId = uuid(form, "property_id");
    let leaseId: string | null = null;
    if (unitId) {
      const { data: unit } = await supabase.from("units").select("property_id").eq("id", unitId).maybeSingle();
      if (!unit) throw new FormError("Choose a valid unit");
      propertyId = unit.property_id;
      const { data: lease } = await supabase.from("leases").select("id").eq("unit_id", unitId).eq("status", "active").maybeSingle();
      leaseId = lease?.id ?? null;
    }
    if (!propertyId) throw new FormError("Choose a property or unit");
    const { data, error } = await supabase.from("maintenance_requests").insert({
      workspace_id: workspace.id,
      property_id: propertyId,
      unit_id: unitId,
      lease_id: leaseId,
      title: requiredText(form, "title", 120),
      description: text(form, "description", { max: 4000 }),
      category: pick(text(form, "category"), CATEGORIES, "general"),
      priority: pick(text(form, "priority"), PRIORITIES, "normal"),
      vendor_id: uuid(form, "vendor_id"),
      scheduled_for: isoDate(form, "scheduled_for"),
      status: uuid(form, "vendor_id") && isoDate(form, "scheduled_for") ? "scheduled" : "new",
      entry_permitted: form.get("entry_permitted") === "on",
    }).select("id").single();
    if (error) throw error;
    refresh();
    redirect(`/app/maintenance/${data.id}`);
  });
}

export async function updateRequest(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const id = uuid(form, "id", { required: true })!;
    const status = pick(text(form, "status"), STATUSES, "new") as string;
    const completedOn = status === "completed" ? isoDate(form, "completed_on") ?? todayIso(workspace.time_zone) : null;
    const { error } = await supabase.from("maintenance_requests").update({
      status,
      priority: pick(text(form, "priority"), PRIORITIES, "normal"),
      vendor_id: uuid(form, "vendor_id"),
      scheduled_for: isoDate(form, "scheduled_for"),
      completed_on: completedOn,
    }).eq("id", id);
    if (error) throw error;
    const note = text(form, "note", { max: 4000 });
    if (note) await addNote(supabase, id, note, form.get("visible_to_tenant") === "on");
    refresh(id);
    return { ok: "Request updated." };
  });
}

async function addNote(supabase: Awaited<ReturnType<typeof requireWriter>>["supabase"], requestId: string, body: string, visible: boolean) {
  const { data: req } = await supabase.from("maintenance_requests").select("workspace_id").eq("id", requestId).maybeSingle();
  if (!req) throw new FormError("That request no longer exists.");
  const { error } = await supabase.from("maintenance_updates")
    .insert({ workspace_id: req.workspace_id, request_id: requestId, body, visible_to_tenant: visible });
  if (error) throw error;
}

export async function addUpdate(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWriter();
    const id = uuid(form, "id", { required: true })!;
    await addNote(supabase, id, requiredText(form, "note", 4000), form.get("visible_to_tenant") === "on");
    refresh(id);
    return { ok: "Note added." };
  });
}

/** Registers photos the browser already uploaded to storage under this request's folder. */
export async function addPhotos(requestId: string, paths: string[]): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const prefix = `${workspace.id}/${requestId}/`;
    if (!paths.length || paths.length > 20 || paths.some((p) => !p.startsWith(prefix) || p.includes(".."))) {
      throw new FormError("Those photos could not be saved.");
    }
    const { error } = await supabase.from("maintenance_photos")
      .insert(paths.map((p) => ({ workspace_id: workspace.id, request_id: requestId, storage_path: p })));
    if (error) throw error;
    refresh(requestId);
    return { ok: `${paths.length} photo${paths.length === 1 ? "" : "s"} added.` };
  });
}

/** Records what the job cost: paid now from a bank account, or entered as a bill to pay later. */
export async function recordCost(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const id = uuid(form, "id", { required: true })!;
    const { data: req } = await supabase.from("maintenance_requests")
      .select("id, entity_id, property_id, unit_id, vendor_id, title, vendors(name)").eq("id", id).maybeSingle();
    if (!req) throw new FormError("That request no longer exists.");
    const amountCents = dollars(form, "amount", { required: true })!;
    const date = isoDate(form, "date", { required: true })!;
    const expenseAccount = await account(supabase, req.entity_id, uuid(form, "expense_account_id", { required: true })!, "expense");
    const vendorName = (req.vendors as unknown as { name: string } | null)?.name;
    const memo = `${req.title}${vendorName ? ` (${vendorName})` : ""}`;

    if (text(form, "how") === "bill") {
      const payee = vendorName ?? text(form, "payee", { max: 120 });
      if (!payee) throw new FormError("Assign a vendor to the request, or enter who the bill is from");
      const billId = crypto.randomUUID();
      const entryId = await postEntry(supabase, billEntry({
        billId, entityId: req.entity_id, date, amountCents, expenseAccount,
        propertyId: req.property_id, vendorId: req.vendor_id ?? undefined, memo,
      }));
      const { error } = await supabase.from("bills").insert({
        id: billId, workspace_id: workspace.id, entity_id: req.entity_id, vendor_id: req.vendor_id, payee,
        bill_date: date, due_date: isoDate(form, "due_date"), amount_cents: amountCents,
        expense_account_id: expenseAccount, property_id: req.property_id, memo: req.title,
        journal_entry_id: entryId, maintenance_request_id: req.id,
      });
      if (error) throw error;
    } else {
      await postEntry(supabase, expenseEntry({
        entityId: req.entity_id, date, amountCents, expenseAccount,
        paidFromAccount: await account(supabase, req.entity_id, uuid(form, "bank_account_id", { required: true })!, "bank"),
        propertyId: req.property_id, unitId: req.unit_id ?? undefined, vendorId: req.vendor_id ?? undefined,
        memo, sourceId: req.id,
      }));
    }
    refresh(id);
    revalidatePath("/app/accounting", "layout");
    return { ok: "Cost recorded in the books." };
  });
}
