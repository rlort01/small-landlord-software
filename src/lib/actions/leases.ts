"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireWriter } from "@/lib/auth";
import { type ActionState, FormError, dollars, handle, integer, isoDate, requiredText, text, uuid } from "@/lib/forms";
import { correctCharges, loadLease, syncLease } from "@/lib/jobs/lease-charges";
import { receivePayment } from "@/lib/ledger/posting";
import { postEntry } from "@/lib/ledger/post";
import { money, shortDate, todayIso } from "@/lib/format";
import { checkLease, type ComplianceIssue, type StateRule } from "@/lib/compliance";
import { isIsoDate, startOfNextMonth } from "@/lib/dates";

interface UnitRow {
  id: string;
  property_id: string;
  properties: { entity_id: string } | null;
}

type Supabase = Awaited<ReturnType<typeof requireWriter>>["supabase"];
type StateProperty = { properties: { state: string } };

/** The lease form's money and rule fields, shared by new and edited leases. */
function readTerms(form: FormData) {
  const startDate = isoDate(form, "start_date", { required: true })!;
  const endDate = isoDate(form, "end_date");
  if (endDate && endDate < startDate) throw new FormError("End date must be after the start date");
  const lateFeeCents = dollars(form, "late_fee", { allowZero: true }) ?? 0;
  const capCents = dollars(form, "late_fee_cap", { allowZero: true }) || null;
  if (capCents && capCents < lateFeeCents) throw new FormError("The late fee limit can't be less than one late fee");
  return {
    start_date: startDate,
    end_date: endDate,
    after_end: text(form, "after_end") === "stop" ? "stop" : "month_to_month",
    rent_due_day: integer(form, "rent_due_day", 1, 28, 1),
    late_fee_type: lateFeeCents > 0 ? "flat" : "none",
    late_fee_amount: lateFeeCents,
    late_fee_cap_cents: capCents,
    late_fee_grace_days: integer(form, "late_fee_grace_days", 0, 31, 5),
  };
}

/** Compares terms with the state's rules. Limits block saving unless the owner acknowledges them. */
async function reviewStateRules(
  supabase: Supabase, form: FormData, state: string,
  terms: { rentCents: number; depositCents: number; lateFeeType: "none" | "flat" | "percent"; lateFeeAmount: number; graceDays: number },
): Promise<ComplianceIssue[]> {
  const { data: rules, error } = await supabase.from("state_rules").select("*").eq("state", state);
  if (error) throw error;
  const issues = checkLease(terms, (rules ?? []) as StateRule[]).filter((i) => i.level === "guard");
  if (issues.length && form.get("acknowledge_rules") !== "on") {
    throw new FormError(`${state} rules flagged: ${issues.map((i) => i.message).join(" ")} Fix the terms, or check "I've reviewed the state rules" to save anyway (your override is logged).`);
  }
  return issues;
}

async function logAcknowledgments(supabase: Supabase, issues: ComplianceIssue[], ids: { workspace_id: string; lease_id: string; property_id: string; state: string }) {
  if (!issues.length) return;
  const { error } = await supabase.from("compliance_acknowledgments").insert(issues.map((i) => ({ ...ids, rule_key: i.ruleKey, message: i.message })));
  if (error) throw error;
}

function leaseChanged(leaseId: string) {
  revalidatePath(`/app/leases/${leaseId}`);
  revalidatePath("/app");
}

export async function createLease(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const unitId = uuid(form, "unit_id", { required: true })!;
    const terms = readTerms(form);
    const rentCents = dollars(form, "rent", { required: true })!;
    const depositCents = dollars(form, "deposit", { allowZero: true }) ?? 0;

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

    const state = (unit.properties as unknown as { state: string }).state;
    const issues = await reviewStateRules(supabase, form, state, {
      rentCents, depositCents, lateFeeType: terms.late_fee_type as "none" | "flat", lateFeeAmount: terms.late_fee_amount, graceDays: terms.late_fee_grace_days,
    });

    const { data: lease, error } = await supabase
      .from("leases")
      .insert({
        workspace_id: workspace.id,
        unit_id: unitId,
        status: "active",
        ...terms,
        rent_cents: rentCents,
        deposit_cents: depositCents,
        deposit_held_at: text(form, "deposit_held_at", { max: 200 }),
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

    await logAcknowledgments(supabase, issues, { workspace_id: workspace.id, lease_id: lease.id, property_id: unit.property_id, state });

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

    await syncLease(supabase, lease.id, todayIso(workspace.time_zone));
    revalidatePath("/app");
    redirect(`/app/leases/${lease.id}`);
  });
}

/** Posts anything due now for a lease, including late fees. Idempotent. */
export async function syncLeaseCharges(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const leaseId = uuid(form, "lease_id", { required: true })!;
    await syncLease(supabase, leaseId, todayIso(workspace.time_zone));
    revalidatePath(`/app/leases/${leaseId}`);
    return { ok: "Charges are up to date." };
  });
}

/** Records a payment received outside the app (cash, check, Zelle and so on). */
export async function recordPayment(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWriter();
    const leaseId = uuid(form, "lease_id", { required: true })!;
    const method = text(form, "method") === "cash" ? "cash" : "check";
    const { ctx } = await loadLease(supabase, leaseId);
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

/** Corrects a lease's terms. Charges already posted are adjusted to match, as new entries dated today. */
export async function updateLease(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const leaseId = uuid(form, "lease_id", { required: true })!;
    const { data: lease, error } = await supabase.from("leases")
      .select(`status, rent_cents, deposit_cents, billing_start_date, late_fee_type, late_fee_amount,
               units!inner(property_id, properties!inner(state)), lease_rent_changes(id)`).eq("id", leaseId).maybeSingle();
    if (error) throw error;
    if (!lease) throw new FormError("Lease not found");
    if (lease.status !== "active") throw new FormError("Only an active lease can be edited.");

    const terms = readTerms(form);
    // The form edits flat fees. Leave a percent fee alone unless a flat one replaces it.
    const keepPercent = lease.late_fee_type === "percent" && terms.late_fee_amount === 0;
    const lateFee = keepPercent
      ? { late_fee_type: "percent" as const, late_fee_amount: Number(lease.late_fee_amount) }
      : { late_fee_type: terms.late_fee_type as "none" | "flat", late_fee_amount: terms.late_fee_amount };
    const rentCents = lease.lease_rent_changes.length ? Number(lease.rent_cents) : dollars(form, "rent", { required: true })!;
    // An imported deposit was entered as already held, so it isn't billed or corrected here.
    const depositCents = lease.billing_start_date ? Number(lease.deposit_cents) : dollars(form, "deposit", { allowZero: true }) ?? 0;
    const unit = lease.units as unknown as { property_id: string } & StateProperty;
    const issues = await reviewStateRules(supabase, form, unit.properties.state, {
      rentCents, depositCents, lateFeeType: lateFee.late_fee_type, lateFeeAmount: lateFee.late_fee_amount, graceDays: terms.late_fee_grace_days,
    });

    const { error: saveError } = await supabase.from("leases")
      .update({ ...terms, ...lateFee, rent_cents: rentCents, deposit_cents: depositCents }).eq("id", leaseId);
    if (saveError) throw saveError;
    await logAcknowledgments(supabase, issues, { workspace_id: workspace.id, lease_id: leaseId, property_id: unit.property_id, state: unit.properties.state });
    const corrected = await correctCharges(supabase, leaseId, todayIso(workspace.time_zone), "lease correction");
    leaseChanged(leaseId);
    return { ok: corrected ? "Lease saved. The tenant ledger was corrected to match." : "Lease saved." };
  });
}

/** Sets a new end date (or month to month), and optionally a new rent from a later month. */
export async function renewLease(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const leaseId = uuid(form, "lease_id", { required: true })!;
    const today = todayIso(workspace.time_zone);
    const { data: lease, error } = await supabase.from("leases")
      .select("status, end_date, after_end, rent_cents, lease_rent_changes(effective_month, new_rent_cents)").eq("id", leaseId).maybeSingle();
    if (error) throw error;
    if (lease?.status !== "active") throw new FormError("Only an active lease can be renewed.");

    const monthToMonth = form.get("month_to_month") === "on";
    const endDate = monthToMonth ? null : isoDate(form, "end_date");
    if (endDate && endDate <= today) throw new FormError("The new end date must be in the future");
    if (endDate && lease.end_date && endDate <= lease.end_date) throw new FormError("The new end date must be after the current one. To shorten the lease, edit it instead.");
    const rentCents = dollars(form, "new_rent");
    if (!monthToMonth && !endDate && !rentCents) throw new FormError("Enter a new end date, choose month to month, or enter a new rent");

    let rentMessage = "";
    if (rentCents) {
      const month = text(form, "rent_from", { required: true, max: 7 })!;
      const effective = `${month}-01`;
      if (!isIsoDate(effective) || effective < startOfNextMonth(today)) throw new FormError("The new rent can start next month or later");
      const changes = [...lease.lease_rent_changes].sort((a, b) => a.effective_month.localeCompare(b.effective_month));
      if (changes.some((c) => c.effective_month >= effective)) throw new FormError("A rent change is already set for that month or later. Cancel it first.");
      const before = changes.length ? Number(changes[changes.length - 1].new_rent_cents) : Number(lease.rent_cents);
      if (before === rentCents) throw new FormError("That's already the rent");
      const { error: rentError } = await supabase.from("lease_rent_changes").insert({
        workspace_id: workspace.id, lease_id: leaseId, effective_month: effective, old_rent_cents: before, new_rent_cents: rentCents,
      });
      if (rentError) throw rentError;
      rentMessage = ` Rent changes to ${money(rentCents)} on ${shortDate(effective)}.`;
    }
    if (monthToMonth || endDate) {
      const { error: saveError } = await supabase.from("leases")
        .update({ end_date: endDate, ...(monthToMonth ? { after_end: "month_to_month" } : {}) }).eq("id", leaseId);
      if (saveError) throw saveError;
      // A lease that had stopped billing at its old end date picks up from there.
      await correctCharges(supabase, leaseId, today, "lease renewal");
    }
    leaseChanged(leaseId);
    const term = monthToMonth ? "The lease is now month to month." : endDate ? `The lease now runs to ${shortDate(endDate)}.` : "";
    return { ok: `${term}${rentMessage} Check your state's notice rules, and get the tenant's signature on anything that changes the lease.`.trim() };
  });
}

export async function cancelRentChange(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const { data: change } = await supabase.from("lease_rent_changes").select("id, lease_id, effective_month, applied_at")
      .eq("id", uuid(form, "id", { required: true })!).maybeSingle();
    if (!change) throw new FormError("Rent change not found");
    if (change.applied_at || change.effective_month <= todayIso(workspace.time_zone)) throw new FormError("That rent change has already started.");
    // Each change records the rent before it, so take them off from the end.
    const { data: later } = await supabase.from("lease_rent_changes").select("id")
      .eq("lease_id", change.lease_id).gt("effective_month", change.effective_month).limit(1);
    if (later?.length) throw new FormError("Cancel the later rent change first.");
    const { error } = await supabase.from("lease_rent_changes").delete().eq("id", change.id);
    if (error) throw error;
    leaseChanged(change.lease_id);
    return { ok: "Rent change canceled." };
  });
}

/** Adds a monthly charge like pet rent or parking, billed on each rent due date. */
export async function addRecurringCharge(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const leaseId = uuid(form, "lease_id", { required: true })!;
    const { data: lease } = await supabase.from("leases").select("status").eq("id", leaseId).maybeSingle();
    if (lease?.status !== "active") throw new FormError("Only an active lease can have monthly charges.");
    const startDate = isoDate(form, "start_date", { required: true })!;
    const endDate = isoDate(form, "end_date");
    if (endDate && endDate < startDate) throw new FormError("End date must be after the start date");
    const { error } = await supabase.from("lease_recurring_charges").insert({
      workspace_id: workspace.id, lease_id: leaseId, description: requiredText(form, "description", 80),
      amount_cents: dollars(form, "amount", { required: true })!, start_date: startDate, end_date: endDate,
    });
    if (error) throw error;
    await syncLease(supabase, leaseId, todayIso(workspace.time_zone));
    leaseChanged(leaseId);
    return { ok: "Monthly charge added." };
  });
}

/** Stops a monthly charge after today. What's already billed stays. */
export async function stopRecurringCharge(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const id = uuid(form, "id", { required: true })!;
    const { data: charge, error } = await supabase.from("lease_recurring_charges")
      .update({ end_date: todayIso(workspace.time_zone) }).eq("id", id).select("lease_id").maybeSingle();
    if (error) throw error;
    if (!charge) throw new FormError("Charge not found");
    leaseChanged(charge.lease_id);
    return { ok: "Stopped. Anything already billed stays on the ledger." };
  });
}

/** Ends a lease at move-out. Starts the state's deposit-return countdown. */
export async function endLease(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWriter();
    const leaseId = uuid(form, "lease_id", { required: true })!;
    const moveOut = isoDate(form, "move_out_date", { required: true })!;
    const { data: lease } = await supabase.from("leases").select("start_date").eq("id", leaseId).maybeSingle();
    if (!lease) throw new FormError("Lease not found");
    if (moveOut < lease.start_date) throw new FormError("Move-out date must be on or after the lease start date");
    const { data: open } = await supabase.from("lease_documents").select("id").eq("lease_id", leaseId).eq("status", "sent");
    const { data: ended, error } = await supabase.from("leases")
      .update({ status: "ended", ended_at: moveOut, move_out_date: moveOut, prorate_last_month: form.get("prorate_last_month") === "on" })
      .eq("id", leaseId).eq("status", "active").select("id");
    if (error) throw error;
    if (!ended?.length) throw new FormError("This lease has already ended.");
    const corrected = await correctCharges(supabase, leaseId, todayIso(workspace.time_zone), "move-out");
    leaseChanged(leaseId);
    return { ok: `Lease ended.${corrected ? " Rent billed past the move-out date was credited." : ""}${open?.length ? " Documents still waiting for signature were left open." : ""}` };
  });
}

export async function updateDepositTracking(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWriter();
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
