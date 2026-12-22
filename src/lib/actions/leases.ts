"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth";
import { type ActionState, FormError, dollars, handle, integer, isoDate, text, uuid } from "@/lib/forms";
import type { LeaseTerms } from "@/lib/leases/charges";
import { syncLease } from "@/lib/jobs/lease-charges";
import { receivePayment, type LeaseContext } from "@/lib/ledger/posting";
import { postEntry } from "@/lib/ledger/post";
import { todayIso } from "@/lib/format";
import { checkLease, type StateRule } from "@/lib/compliance";

interface UnitRow {
  id: string;
  property_id: string;
  properties: { entity_id: string } | null;
}

async function loadLeaseContext(
  supabase: Awaited<ReturnType<typeof requireWorkspace>>["supabase"],
  leaseId: string,
): Promise<{ ctx: LeaseContext; terms: LeaseTerms }> {
  const { data, error } = await supabase
    .from("leases")
    .select(`id, unit_id, start_date, end_date, rent_cents, rent_due_day, prorate_first_month,
             late_fee_grace_days, late_fee_type, late_fee_amount, billing_start_date,
             units!inner(property_id, properties!inner(entity_id)),
             lease_tenants(tenant_id, is_primary)`)
    .eq("id", leaseId)
    .single();
  if (error) throw error;
  const unit = data.units as unknown as { property_id: string; properties: { entity_id: string } };
  const tenants = (data.lease_tenants ?? []) as { tenant_id: string; is_primary: boolean }[];
  const primary = tenants.find((t) => t.is_primary) ?? tenants[0];
  return {
    ctx: {
      entityId: unit.properties.entity_id,
      propertyId: unit.property_id,
      unitId: data.unit_id,
      leaseId: data.id,
      tenantId: primary?.tenant_id,
    },
    terms: {
      id: data.id,
      startDate: data.start_date,
      endDate: data.end_date,
      rentCents: Number(data.rent_cents),
      rentDueDay: data.rent_due_day,
      prorateFirstMonth: data.prorate_first_month,
      lateFeeGraceDays: data.late_fee_grace_days,
      lateFeeType: data.late_fee_type,
      lateFeeAmount: Number(data.late_fee_amount),
      billingStartDate: data.billing_start_date,
    },
  };
}

export async function createLease(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const unitId = uuid(form, "unit_id", { required: true })!;
    const startDate = isoDate(form, "start_date", { required: true })!;
    const endDate = isoDate(form, "end_date");
    if (endDate && endDate < startDate) throw new FormError("End date must be after the start date");
    const rentCents = dollars(form, "rent", { required: true })!;
    const depositCents = dollars(form, "deposit", { allowZero: true }) ?? 0;
    const lateFeeCents = dollars(form, "late_fee", { allowZero: true }) ?? 0;

    // Tenant: pick an existing one or add a new one inline.
    let tenantId = uuid(form, "tenant_id");
    if (!tenantId) {
      const first = text(form, "first_name", { max: 80 });
      const last = text(form, "last_name", { max: 80 });
      if (!first || !last) throw new FormError("Choose a tenant or enter the new tenant's name");
      const { data, error } = await supabase
        .from("tenants")
        .insert({ workspace_id: workspace.id, first_name: first, last_name: last,
                  email: text(form, "email", { max: 200 }), phone: text(form, "phone", { max: 30 }) })
        .select("id")
        .single();
      if (error) throw error;
      tenantId = data.id as string;
    }

    const { data: unit, error: unitError } = await supabase
      .from("units").select("id, property_id, properties!inner(entity_id, state)").eq("id", unitId).single<UnitRow>();
    if (unitError || !unit) throw new FormError("Choose a valid unit");

    // State rules: block numeric limits unless the owner acknowledges them.
    const state = (unit.properties as unknown as { state: string }).state;
    const graceDays = integer(form, "late_fee_grace_days", 0, 31, 5);
    const { data: rules } = await supabase.from("state_rules").select("*").eq("state", state);
    const issues = checkLease(
      { rentCents, depositCents, lateFeeType: lateFeeCents > 0 ? "flat" : "none", lateFeeAmount: lateFeeCents, graceDays },
      (rules ?? []) as StateRule[],
    ).filter((i) => i.level === "guard");
    if (issues.length && form.get("acknowledge_rules") !== "on") {
      throw new FormError(`${state} rules flagged: ${issues.map((i) => i.message).join(" ")} Fix the terms, or check "I've reviewed the state rules" to save anyway (your override is logged).`);
    }

    const { data: lease, error } = await supabase
      .from("leases")
      .insert({
        workspace_id: workspace.id,
        unit_id: unitId,
        status: "active",
        start_date: startDate,
        end_date: endDate,
        rent_cents: rentCents,
        rent_due_day: integer(form, "rent_due_day", 1, 28, 1),
        deposit_cents: depositCents,
        late_fee_grace_days: graceDays,
        deposit_held_at: text(form, "deposit_held_at", { max: 200 }),
        late_fee_type: lateFeeCents > 0 ? "flat" : "none",
        late_fee_amount: lateFeeCents,
        prorate_first_month: form.get("prorate_first_month") === "on",
      })
      .select("id")
      .single();
    if (error) throw error;

    const { error: ltError } = await supabase
      .from("lease_tenants")
      .insert({ lease_id: lease.id, tenant_id: tenantId, workspace_id: workspace.id, is_primary: true });
    if (ltError) {
      await supabase.from("leases").delete().eq("id", lease.id); // nothing posted yet, safe to undo
      throw ltError;
    }

    if (issues.length) {
      await supabase.from("compliance_acknowledgments").insert(issues.map((i) => ({
        workspace_id: workspace.id, lease_id: lease.id, property_id: unit.property_id, state, rule_key: i.ruleKey, message: i.message,
      })));
    }

    // From a rental application: link it and bring over the other occupants.
    const applicationId = uuid(form, "application_id");
    if (applicationId) {
      const { data: app } = await supabase.from("rental_applications").select("id, details, tenant_id").eq("id", applicationId).maybeSingle();
      if (app && app.tenant_id === tenantId) {
        await supabase.from("rental_applications").update({ lease_id: lease.id }).eq("id", app.id);
        const occupants = ((app.details as { occupants?: { name?: string; relationship?: string }[] } | null)?.occupants ?? [])
          .filter((o) => o.name?.trim())
          .map((o) => ({ workspace_id: workspace.id, lease_id: lease.id, name: o.name!.trim(), relationship: o.relationship ?? null }));
        if (occupants.length) await supabase.from("lease_occupants").insert(occupants);
      }
    }

    await syncLease(supabase, lease.id, todayIso());
    revalidatePath("/app");
    redirect(`/app/leases/${lease.id}`);
  });
}

/** Posts anything due now for a lease, including late fees. Idempotent. */
export async function syncLeaseCharges(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const leaseId = uuid(form, "lease_id", { required: true })!;
    await syncLease(supabase, leaseId, todayIso());
    revalidatePath(`/app/leases/${leaseId}`);
    return { ok: "Charges are up to date." };
  });
}

/** Records a payment received outside the app (cash, check, Zelle and so on). */
export async function recordPayment(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const leaseId = uuid(form, "lease_id", { required: true })!;
    const method = text(form, "method") === "cash" ? "cash" : "check";
    const { ctx } = await loadLeaseContext(supabase, leaseId);
    await postEntry(
      supabase,
      receivePayment({
        lease: ctx,
        date: isoDate(form, "date", { required: true })!,
        amountCents: dollars(form, "amount", { required: true })!,
        method,
      }),
    );
    revalidatePath(`/app/leases/${leaseId}`);
    revalidatePath("/app");
    return { ok: "Payment recorded." };
  });
}

/** Ends a lease at move-out. Starts the state's deposit-return countdown. */
export async function endLease(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const leaseId = uuid(form, "lease_id", { required: true })!;
    const moveOut = isoDate(form, "move_out_date", { required: true })!;
    const { data: lease } = await supabase.from("leases").select("start_date").eq("id", leaseId).maybeSingle();
    if (!lease) throw new FormError("Lease not found");
    if (moveOut < lease.start_date) throw new FormError("Move-out date must be on or after the lease start date");
    const { data: open } = await supabase.from("lease_documents").select("id").eq("lease_id", leaseId).eq("status", "sent");
    const { error } = await supabase.from("leases")
      .update({ status: "ended", ended_at: moveOut, move_out_date: moveOut }).eq("id", leaseId).eq("status", "active");
    if (error) throw error;
    revalidatePath(`/app/leases/${leaseId}`);
    revalidatePath("/app");
    return { ok: `Lease ended.${open?.length ? " Documents still waiting for signature were left open." : ""}` };
  });
}

export async function updateDepositTracking(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const leaseId = uuid(form, "lease_id", { required: true })!;
    const { error } = await supabase.from("leases").update({
      deposit_held_at: text(form, "deposit_held_at", { max: 200 }),
      deposit_returned_on: isoDate(form, "deposit_returned_on"),
    }).eq("id", leaseId);
    if (error) throw error;
    revalidatePath(`/app/leases/${leaseId}`);
    revalidatePath("/app/compliance");
    return { ok: "Deposit details saved." };
  });
}
