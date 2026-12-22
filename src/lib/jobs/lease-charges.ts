import type { SupabaseClient } from "@supabase/supabase-js";
import { accountZones } from "../account-zones";
import { type IsoDate, addDays } from "../dates";
import {
  type LeaseTerms, type LedgerLine, type RentCharge, lastBilledDay, lateFeeFor, recurringChargesThrough, rentChargesThrough, splitOwed,
} from "../leases/charges";
import { type JournalEntryDraft, type LeaseContext, adjustDeposit, chargeDeposit, chargeTenant, creditTenant } from "../ledger/posting";
import { postEntry } from "../ledger/post";
import { todayIso } from "../format";

/** Late fees are only assessed automatically for recent periods, never back-dated en masse. */
export const LATE_FEE_LOOKBACK_DAYS = 45;

/** How long the daily job keeps visiting an ended lease, so a last charge due after move-out still posts. */
const ENDED_LEASE_DAYS = 31;

/** Deposit, rent and monthly-extra entries that should exist for a lease as of a date. Idempotent keys make re-posting safe. */
export function planCharges(ctx: LeaseContext, terms: LeaseTerms, depositCents: number, asOf: IsoDate): JournalEntryDraft[] {
  const drafts: JournalEntryDraft[] = [];
  // An imported lease's deposit was collected before; the import books it as an opening balance.
  if (depositCents > 0 && terms.startDate <= asOf && !terms.billingStartDate) drafts.push(chargeDeposit(ctx, terms.startDate, depositCents));
  for (const c of rentChargesThrough(terms, asOf)) {
    drafts.push(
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
  for (const c of recurringChargesThrough(terms, asOf)) {
    drafts.push(
      chargeTenant({
        lease: ctx,
        date: c.dueDate,
        amountCents: c.amountCents,
        income: "other_income",
        sourceType: "recurring_charge",
        memo: `${c.description} ${c.period}`,
        idempotencyKey: c.idempotencyKey,
      }),
    );
  }
  return drafts;
}

/**
 * The late fee to assess, if any: for the most recent rent period whose grace
 * period has ended within the lookback window, when the tenant still owes money.
 * owedCents is what they owe apart from late fees, after rent is posted; charges
 * due after that period are subtracted so a new month's rent never triggers a fee.
 */
export function planLateFee(
  ctx: LeaseContext,
  terms: LeaseTerms,
  charges: RentCharge[],
  owedCents: number,
  asOf: IsoDate,
  unpaidLateFeesCents = 0,
): JournalEntryDraft | null {
  const windowStart = addDays(asOf, -LATE_FEE_LOOKBACK_DAYS);
  const extras = recurringChargesThrough(terms, asOf);
  for (let i = charges.length - 1; i >= 0; i--) {
    const charge = charges[i];
    const laterCharges = [...charges.slice(i + 1), ...extras.filter((c) => c.dueDate > charge.dueDate)]
      .reduce((s, c) => s + c.amountCents, 0);
    const fee = lateFeeFor(terms, charge, owedCents - laterCharges, asOf, unpaidLateFeesCents);
    if (!fee) continue;
    if (fee.assessDate < windowStart) return null;
    return chargeTenant({
      lease: ctx,
      date: fee.assessDate,
      amountCents: fee.amountCents,
      income: "late_fee_income",
      sourceType: "late_fee",
      memo: `Late fee ${fee.period}`,
      idempotencyKey: fee.idempotencyKey,
    });
  }
  return null;
}

export interface LeaseRow {
  id: string;
  workspace_id: string;
  status: string;
  move_out_date: string | null;
  after_end: "month_to_month" | "stop";
  prorate_last_month: boolean;
  unit_id: string;
  start_date: string;
  end_date: string | null;
  rent_cents: number;
  rent_due_day: number;
  deposit_cents: number;
  prorate_first_month: boolean;
  late_fee_grace_days: number;
  late_fee_type: LeaseTerms["lateFeeType"];
  late_fee_amount: number;
  late_fee_cap_cents: number | null;
  billing_start_date: string | null;
  units: { property_id: string; properties: { entity_id: string } };
  lease_tenants: { tenant_id: string; is_primary: boolean }[];
  lease_rent_changes: { id: string; effective_month: string; old_rent_cents: number; new_rent_cents: number; applied_at: string | null }[];
  lease_recurring_charges: { id: string; description: string; amount_cents: number; start_date: string; end_date: string | null }[];
}

/** The columns of LeaseRow, apart from its unit and tenants. */
export const LEASE_TERMS = `id, workspace_id, status, move_out_date, after_end, prorate_last_month, unit_id, start_date, end_date, rent_cents, rent_due_day,
  deposit_cents, prorate_first_month, late_fee_grace_days, late_fee_type, late_fee_amount, late_fee_cap_cents, billing_start_date,
  lease_rent_changes(id, effective_month, old_rent_cents, new_rent_cents, applied_at),
  lease_recurring_charges(id, description, amount_cents, start_date, end_date)`;
const LEASE_SELECT = `${LEASE_TERMS}, units!inner(property_id, properties!inner(entity_id)), lease_tenants(tenant_id, is_primary)`;

export interface LoadedLease {
  ctx: LeaseContext;
  terms: LeaseTerms;
  depositCents: number;
  status: string;
}

export function toLease(row: LeaseRow): LoadedLease {
  const primary = row.lease_tenants.find((t) => t.is_primary) ?? row.lease_tenants[0];
  return {
    ctx: {
      entityId: row.units.properties.entity_id,
      propertyId: row.units.property_id,
      unitId: row.unit_id,
      leaseId: row.id,
      tenantId: primary?.tenant_id,
    },
    terms: {
      id: row.id,
      startDate: row.start_date,
      endDate: lastBilledDay({
        status: row.status, endDate: row.end_date, moveOutDate: row.move_out_date,
        afterEnd: row.after_end, prorateLastMonth: row.prorate_last_month,
      }),
      rentCents: Number(row.rent_cents),
      rentDueDay: row.rent_due_day,
      prorateFirstMonth: row.prorate_first_month,
      lateFeeGraceDays: row.late_fee_grace_days,
      lateFeeType: row.late_fee_type,
      lateFeeAmount: Number(row.late_fee_amount),
      lateFeeCapCents: row.late_fee_cap_cents === null ? null : Number(row.late_fee_cap_cents),
      billingStartDate: row.billing_start_date,
      rentChanges: row.lease_rent_changes.map((c) => ({
        effectiveMonth: c.effective_month, oldRentCents: Number(c.old_rent_cents), newRentCents: Number(c.new_rent_cents),
      })),
      recurring: row.lease_recurring_charges.map((r) => ({
        id: r.id, description: r.description, amountCents: Number(r.amount_cents), startDate: r.start_date, endDate: r.end_date,
      })),
    },
    depositCents: Number(row.deposit_cents),
    status: row.status,
  };
}

async function readLease(supabase: SupabaseClient, leaseId: string): Promise<LeaseRow> {
  const { data, error } = await supabase.from("leases").select(LEASE_SELECT).eq("id", leaseId).single();
  if (error) throw new Error(error.message);
  return data as unknown as LeaseRow;
}

/** A lease's billing terms and the ids its ledger entries need. */
export async function loadLease(supabase: SupabaseClient, leaseId: string): Promise<LoadedLease> {
  return toLease(await readLease(supabase, leaseId));
}

type LedgerRow = LedgerLine & { idempotency_key: string | null };

/** The whole tenant ledger, oldest first. The database returns at most 1,000 rows per request. */
async function readLedger(supabase: SupabaseClient, leaseId: string): Promise<LedgerRow[]> {
  const rows: LedgerRow[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await supabase.from("lease_ledger")
      .select("source_type, charge_cents, payment_cents, reverses_source_type, is_reversed, idempotency_key")
      .eq("lease_id", leaseId).order("entry_date").order("created_at").order("line_id").range(from, from + page - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as LedgerRow[]));
    if (!data || data.length < page) return rows;
  }
}

export interface SyncResult {
  leaseId: string;
  posted: number;
  lateFee: boolean;
  error?: string;
}

/** Posts everything due for one lease. Safe to run any number of times. */
export async function syncLease(supabase: SupabaseClient, leaseId: string, asOf: IsoDate): Promise<SyncResult> {
  return syncLoaded(supabase, await readLease(supabase, leaseId), asOf);
}

async function syncLoaded(supabase: SupabaseClient, row: LeaseRow, asOf: IsoDate): Promise<SyncResult> {
  const { ctx, terms, depositCents, status } = toLease(row);
  const ledger = await readLedger(supabase, row.id);
  // Anything posted before stays as it is, including a charge the owner undid.
  const posted = new Set(ledger.map((l) => l.idempotency_key));
  const drafts = planCharges(ctx, terms, depositCents, asOf).filter((d) => !posted.has(d.idempotencyKey!));
  for (const d of drafts) await postEntry(supabase, d);

  // A bank payment takes days to clear. The tenant has paid, so it doesn't count as late;
  // if it fails, the next run sees the full balance and assesses the fee then.
  const { data: clearing, error: clearingError } = await supabase
    .from("payments").select("amount_cents").eq("lease_id", row.id).eq("status", "processing");
  if (clearingError) throw new Error(clearingError.message);
  const { owedCents, lateFeesCents } = splitOwed([
    ...ledger,
    ...drafts.map((d) => ({ source_type: d.sourceType, charge_cents: d.lines[0].debitCents ?? 0, payment_cents: 0 })),
  ]);
  const owed = owedCents - (clearing ?? []).reduce((s, p) => s + Number(p.amount_cents), 0);
  // No new late fees for the days after an ended lease's last day.
  const lateAsOf = status === "ended" && terms.endDate && terms.endDate < asOf ? terms.endDate : asOf;
  const fee = planLateFee(ctx, terms, rentChargesThrough(terms, asOf), owed, lateAsOf, lateFeesCents);
  const newFee = fee && !posted.has(fee.idempotencyKey!) ? fee : null;
  if (newFee) await postEntry(supabase, newFee);
  return { leaseId: row.id, posted: drafts.length + (newFee ? 1 : 0), lateFee: Boolean(newFee) };
}

const BASE_KEY = /^((?:rent|recurring):[^:]+:\d{4}-\d{2}|deposit:[^:]+)(:adj:\d+)?$/;

/**
 * The entries that bring already-posted rent, extras and deposit in line with
 * the lease's terms after a correction or a move-out. Charges the owner undid
 * stay undone.
 */
export function planCorrections(lease: LoadedLease, ledger: LedgerRow[], asOf: IsoDate, reason: string): JournalEntryDraft[] {
  const { ctx, terms, depositCents } = lease;
  // Look past today: rent already billed isn't taken back because its due day moved to later this month.
  const expected = new Map(planCharges(ctx, terms, depositCents, addDays(asOf, 62)).map((d) => [d.idempotencyKey!, d.lines[0].debitCents ?? 0]));
  const posted = new Map<string, { cents: number; adjustments: number; undone: boolean }>();
  for (const l of ledger) {
    const m = l.idempotency_key?.match(BASE_KEY);
    // An imported deposit was never charged here, so it isn't corrected here either.
    if (!m || (m[1].startsWith("deposit:") && terms.billingStartDate)) continue;
    const p = posted.get(m[1]) ?? { cents: 0, adjustments: 0, undone: false };
    if (m[2]) p.adjustments++;
    else if (l.is_reversed) p.undone = true;
    if (!l.is_reversed) p.cents += Number(l.charge_cents) - Number(l.payment_cents);
    posted.set(m[1], p);
  }

  const drafts: JournalEntryDraft[] = [];
  for (const [key, p] of posted) {
    const change = (expected.get(key) ?? 0) - p.cents;
    if (p.undone || change === 0) continue;
    // Numbered, so a double click posts one adjustment.
    const idempotencyKey = `${key}:adj:${p.adjustments + 1}`;
    if (key.startsWith("deposit:")) {
      drafts.push(adjustDeposit(ctx, asOf, change, idempotencyKey));
      continue;
    }
    const isRent = key.startsWith("rent:");
    const period = key.slice(-7);
    const name = isRent ? "Rent" : terms.recurring?.find((r) => key.startsWith(`recurring:${r.id}:`))?.description ?? "Monthly charge";
    const args = {
      lease: ctx, date: asOf, amountCents: Math.abs(change), idempotencyKey, memo: `${name} ${period} (${reason})`,
      income: isRent ? "rent_income" as const : "other_income" as const,
      sourceType: isRent ? "rent_charge" as const : "recurring_charge" as const,
    };
    drafts.push(change > 0 ? chargeTenant(args) : creditTenant(args));
  }
  return drafts;
}

/** Corrects what was already billed after the lease's terms change, then posts anything newly due. */
export async function correctCharges(supabase: SupabaseClient, leaseId: string, asOf: IsoDate, reason: string): Promise<number> {
  const lease = await loadLease(supabase, leaseId);
  const drafts = planCorrections(lease, await readLedger(supabase, leaseId), asOf, reason);
  for (const d of drafts) await postEntry(supabase, d);
  await syncLease(supabase, leaseId, asOf);
  return drafts.length;
}

/** Makes scheduled rent changes the lease's current rent once their month arrives. */
async function applyRentChanges(supabase: SupabaseClient, row: LeaseRow, asOf: IsoDate) {
  const due = row.lease_rent_changes.filter((c) => !c.applied_at && c.effective_month <= asOf)
    .sort((a, b) => a.effective_month.localeCompare(b.effective_month));
  if (!due.length) return;
  const rent = due[due.length - 1].new_rent_cents;
  const { error } = await supabase.from("leases").update({ rent_cents: rent }).eq("id", row.id);
  if (error) throw new Error(error.message);
  const { error: markError } = await supabase.from("lease_rent_changes")
    .update({ applied_at: new Date().toISOString() }).in("id", due.map((c) => c.id));
  if (markError) throw new Error(markError.message);
}

/**
 * Runs the daily job across every lease still being billed: active, or ended
 * recently enough that a last charge could still come due. One lease failing
 * never stops the rest. Dates are in each account's own time zone.
 */
export async function syncAllActiveLeases(supabase: SupabaseClient, now = new Date()): Promise<SyncResult[]> {
  const results: SyncResult[] = [];
  const pageSize = 500;
  const zoneOf = await accountZones(supabase);
  const endedSince = addDays(todayIso(undefined, now), -ENDED_LEASE_DAYS);
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("leases").select(LEASE_SELECT)
      .or(`status.eq.active,and(status.eq.ended,move_out_date.gte.${endedSince})`)
      .order("id").range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as unknown as LeaseRow[]) {
      const asOf = todayIso(zoneOf(row.workspace_id), now);
      try {
        await applyRentChanges(supabase, row, asOf);
        results.push(await syncLoaded(supabase, row, asOf));
      } catch (e) {
        results.push({ leaseId: row.id, posted: 0, lateFee: false, error: e instanceof Error ? e.message : String(e) });
      }
    }
    if (!data || data.length < pageSize) break;
  }
  return results;
}
