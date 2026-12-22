import type { SupabaseClient } from "@supabase/supabase-js";
import { type IsoDate, addDays } from "../dates";
import { type LeaseTerms, type RentCharge, lateFeeFor, rentChargesThrough } from "../leases/charges";
import { type JournalEntryDraft, type LeaseContext, chargeDeposit, chargeTenant } from "../ledger/posting";
import { postEntry } from "../ledger/post";

/** Late fees are only assessed automatically for recent periods, never back-dated en masse. */
export const LATE_FEE_LOOKBACK_DAYS = 45;

/** Deposit and rent entries that should exist for a lease as of a date. Idempotent keys make re-posting safe. */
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
  return drafts;
}

/**
 * The late fee to assess, if any: for the most recent rent period whose grace
 * period has ended within the lookback window, when the tenant still owes money.
 * balanceDueCents is the lease balance after rent charges are posted; charges
 * due after that period are subtracted so a new month's rent never triggers a fee.
 */
export function planLateFee(
  ctx: LeaseContext,
  terms: LeaseTerms,
  charges: RentCharge[],
  balanceDueCents: number,
  asOf: IsoDate,
): JournalEntryDraft | null {
  const windowStart = addDays(asOf, -LATE_FEE_LOOKBACK_DAYS);
  for (let i = charges.length - 1; i >= 0; i--) {
    const charge = charges[i];
    const laterCharges = charges.slice(i + 1).reduce((s, c) => s + c.amountCents, 0);
    const owedForPeriod = balanceDueCents - laterCharges;
    const fee = lateFeeFor(terms, charge, owedForPeriod, asOf);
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

interface LeaseRow {
  id: string;
  status: string;
  move_out_date: string | null;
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
  billing_start_date: string | null;
  units: { property_id: string; properties: { entity_id: string } };
  lease_tenants: { tenant_id: string; is_primary: boolean }[];
}

const LEASE_SELECT = `id, status, move_out_date, unit_id, start_date, end_date, rent_cents, rent_due_day, deposit_cents, prorate_first_month,
  late_fee_grace_days, late_fee_type, late_fee_amount, billing_start_date,
  units!inner(property_id, properties!inner(entity_id)), lease_tenants(tenant_id, is_primary)`;

function toLease(row: LeaseRow): { ctx: LeaseContext; terms: LeaseTerms; depositCents: number } {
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
      endDate: row.end_date,
      rentCents: Number(row.rent_cents),
      rentDueDay: row.rent_due_day,
      prorateFirstMonth: row.prorate_first_month,
      lateFeeGraceDays: row.late_fee_grace_days,
      lateFeeType: row.late_fee_type,
      lateFeeAmount: Number(row.late_fee_amount),
      billingStartDate: row.billing_start_date,
    },
    depositCents: Number(row.deposit_cents),
  };
}

export interface SyncResult {
  leaseId: string;
  posted: number;
  lateFee: boolean;
  error?: string;
}

/** Posts everything due for one lease. Safe to run any number of times. */
export async function syncLease(supabase: SupabaseClient, leaseId: string, asOf: IsoDate): Promise<SyncResult> {
  const { data, error } = await supabase.from("leases").select(LEASE_SELECT).eq("id", leaseId).single();
  if (error) throw new Error(error.message);
  return syncLoaded(supabase, data as unknown as LeaseRow, asOf);
}

/** The last day a lease can be charged through: an ended lease stops at its move-out date. */
export function billThrough(row: { status: string; move_out_date: string | null; end_date: string | null }, asOf: IsoDate): IsoDate {
  if (row.status !== "ended") return asOf;
  const last = row.move_out_date ?? row.end_date;
  return last && last < asOf ? last : asOf;
}

async function syncLoaded(supabase: SupabaseClient, row: LeaseRow, today: IsoDate): Promise<SyncResult> {
  const asOf = billThrough(row, today);
  const { ctx, terms, depositCents } = toLease(row);
  const drafts = planCharges(ctx, terms, depositCents, asOf);
  for (const d of drafts) await postEntry(supabase, d);

  const { data: bal, error } = await supabase
    .from("lease_balances").select("balance_due_cents").eq("lease_id", row.id).single();
  if (error) throw new Error(error.message);
  // A bank payment takes days to clear. The tenant has paid, so it doesn't count as late;
  // if it fails, the next run sees the full balance and assesses the fee then.
  const { data: clearing, error: clearingError } = await supabase
    .from("payments").select("amount_cents").eq("lease_id", row.id).eq("status", "processing");
  if (clearingError) throw new Error(clearingError.message);
  const owed = Number(bal.balance_due_cents) - (clearing ?? []).reduce((s, p) => s + Number(p.amount_cents), 0);
  const fee = planLateFee(ctx, terms, rentChargesThrough(terms, asOf), owed, asOf);
  if (fee) await postEntry(supabase, fee);
  return { leaseId: row.id, posted: drafts.length + (fee ? 1 : 0), lateFee: Boolean(fee) };
}

/** Runs the daily job across every lease still being billed: active, or ended with a move-out date still ahead. One lease failing never stops the rest. */
export async function syncAllActiveLeases(supabase: SupabaseClient, asOf: IsoDate): Promise<SyncResult[]> {
  const results: SyncResult[] = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("leases").select(LEASE_SELECT)
      .or(`status.eq.active,and(status.eq.ended,move_out_date.gte.${asOf})`).order("id").range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as unknown as LeaseRow[]) {
      try {
        results.push(await syncLoaded(supabase, row, asOf));
      } catch (e) {
        results.push({ leaseId: row.id, posted: 0, lateFee: false, error: e instanceof Error ? e.message : String(e) });
      }
    }
    if (!data || data.length < pageSize) break;
  }
  return results;
}
