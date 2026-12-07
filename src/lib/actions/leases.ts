"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth";
import { type ActionState, FormError, dollars, handle, integer, isoDate, text, uuid } from "@/lib/forms";
import { rentChargesThrough, type LeaseTerms } from "@/lib/leases/charges";
import { chargeDeposit, chargeTenant, receivePayment, type LeaseContext } from "@/lib/ledger/posting";
import { postEntry } from "@/lib/ledger/post";
import { todayIso } from "@/lib/format";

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
             late_fee_grace_days, late_fee_type, late_fee_amount,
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
    },
  };
}

/**
 * Posts the deposit and every rent charge due through today. Safe to call
 * repeatedly: each entry carries an idempotency key, so nothing is charged twice.
 */
async function postCharges(supabase: Awaited<ReturnType<typeof requireWorkspace>>["supabase"], leaseId: string, depositCents: number) {
  const { ctx, terms } = await loadLeaseContext(supabase, leaseId);
  if (depositCents > 0) await postEntry(supabase, chargeDeposit(ctx, terms.startDate, depositCents));
  for (const c of rentChargesThrough(terms, todayIso())) {
    await postEntry(
      supabase,
      chargeTenant({
        lease: ctx,
        date: c.dueDate,
        amountCents: c.amountCents,
        income: "rent_income",
        sourceType: "rent_charge",
        memo: `Rent ${c.period}${c.prorated ? " (prorated)" : ""}`,
        idempotencyKey: c.idempotencyKey,
      }),
    );
  }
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
      .from("units").select("id, property_id, properties!inner(entity_id)").eq("id", unitId).single<UnitRow>();
    if (unitError || !unit) throw new FormError("Choose a valid unit");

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
        late_fee_grace_days: integer(form, "late_fee_grace_days", 0, 31, 5),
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

    await postCharges(supabase, lease.id, depositCents);
    revalidatePath("/app");
    redirect(`/app/leases/${lease.id}`);
  });
}

/** Re-runs charge posting for a lease (e.g. after the month turns). Idempotent. */
export async function syncLeaseCharges(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const leaseId = uuid(form, "lease_id", { required: true })!;
    const { data } = await supabase.from("leases").select("deposit_cents").eq("id", leaseId).single();
    await postCharges(supabase, leaseId, Number(data?.deposit_cents ?? 0));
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
