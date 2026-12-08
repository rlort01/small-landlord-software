"use server";

import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth";
import { FormError, friendlyDbError } from "@/lib/forms";
import { parseCsv } from "@/lib/import/csv";
import { type ColumnMapping, IMPORT_FIELDS, type ImportRow, normalizeRows, propertyKey } from "@/lib/import/mapping";
import { PLAN_DOOR_LIMITS, PLAN_LABELS } from "@/lib/plans";
import { syncLease } from "@/lib/jobs/lease-charges";
import { postEntry } from "@/lib/ledger/post";
import { importedBalanceEntry, importedDepositEntry, type LeaseContext } from "@/lib/ledger/posting";
import { addDays } from "@/lib/dates";
import { todayIso } from "@/lib/format";

export interface ImportInput {
  csv: string;
  mapping: ColumnMapping;
  entityId: string;
  /** YYYY-MM: the first month SkipPM bills rent for imported leases. */
  billingMonth: string;
}

export interface ImportOutcome {
  error?: string;
  created?: { properties: number; units: number; tenants: number; leases: number };
  notes?: string[];
}

const MAX_BYTES = 2_000_000;
const MAX_ROWS = 1000;
const FIELD_KEYS = new Set<string>(IMPORT_FIELDS.map((f) => f.key));
const lower = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Creates properties, units, tenants and active leases from a CSV. Re-running
 * the same file is safe: properties match on street + ZIP, units on their
 * label, tenants on email, and a unit that already has an active lease is
 * left alone. Rent is billed from billingMonth on; the deposit and any balance
 * are booked as opening balances so past months aren't charged again.
 */
export async function runImport(input: ImportInput): Promise<ImportOutcome> {
  try {
    return await importRows(input);
  } catch (e) {
    if (e instanceof FormError) return { error: e.message };
    return { error: friendlyDbError(e instanceof Error ? e.message : String(e)) };
  }
}

async function importRows(input: ImportInput): Promise<ImportOutcome> {
  const { supabase, workspace } = await requireWorkspace();
  if (typeof input.csv !== "string" || !input.csv.trim()) throw new FormError("Choose a CSV file");
  if (input.csv.length > MAX_BYTES) throw new FormError("That file is over 2 MB. Split it into smaller files.");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.billingMonth ?? "")) throw new FormError("Choose the first month SkipPM should bill");
  if (!Array.isArray(input.mapping) || input.mapping.some((m) => m !== null && !FIELD_KEYS.has(m))) {
    throw new FormError("The column matching is invalid. Reload the page and try again.");
  }
  const billingStart = `${input.billingMonth}-01`;

  const { data: entity } = await supabase.from("entities").select("id").eq("id", input.entityId).maybeSingle();
  if (!entity) throw new FormError("Choose which owner (LLC or you) these properties belong to");

  const [, ...dataRows] = parseCsv(input.csv);
  if (!dataRows.length) throw new FormError("That file has no rows under the header");
  if (dataRows.length > MAX_ROWS) throw new FormError(`Import up to ${MAX_ROWS} rows at a time`);
  const all = normalizeRows(dataRows, input.mapping);
  const rows = all.filter((r) => !r.errors.length);
  const notes: string[] = all.filter((r) => r.errors.length).map((r) => `Row ${r.line} skipped: ${r.errors.join("; ")}`);
  if (!rows.length) return { error: "No rows could be imported. Fix the issues shown and try again.", notes };

  // What already exists, so re-imports don't duplicate anything.
  const [{ data: props }, { data: units }, { data: tenants }, { data: active }] = await Promise.all([
    supabase.from("properties").select("id, entity_id, address_line1, postal_code").is("archived_at", null),
    supabase.from("units").select("id, property_id, label, archived_at"),
    supabase.from("tenants").select("id, email"),
    supabase.from("leases").select("unit_id").eq("status", "active"),
  ]);
  const propByKey = new Map((props ?? []).map((p) => [propertyKey({ address: { line1: p.address_line1, city: "", state: "", postalCode: p.postal_code } }), p.id as string]));
  const unitByKey = new Map((units ?? []).map((u) => [`${u.property_id}|${lower(u.label)}`, u as { id: string; archived_at: string | null }]));
  const tenantByEmail = new Map((tenants ?? []).filter((t) => t.email).map((t) => [lower(t.email!), t.id as string]));
  const leasedUnits = new Set((active ?? []).map((l) => l.unit_id as string));

  // Check the plan's door limit before creating anything.
  const activeDoors = (units ?? []).filter((u) => !u.archived_at).length;
  const newUnitKeys = new Set<string>();
  for (const r of rows) {
    const pid = propByKey.get(propertyKey(r));
    if (!pid || !unitByKey.has(`${pid}|${lower(r.unit)}`)) newUnitKeys.add(`${propertyKey(r)}|${lower(r.unit)}`);
  }
  const limit = PLAN_DOOR_LIMITS[workspace.plan];
  if (activeDoors + newUnitKeys.size > limit) {
    throw new FormError(
      `This file adds ${newUnitKeys.size} units and you have ${activeDoors}. The ${PLAN_LABELS[workspace.plan]} plan allows ${limit}. Choose a larger plan under Billing, then import again.`,
    );
  }

  const created = { properties: 0, units: 0, tenants: 0, leases: 0 };
  const unitsPerProperty = new Map<string, number>();
  for (const r of rows) unitsPerProperty.set(propertyKey(r), (unitsPerProperty.get(propertyKey(r)) ?? 0) + 1);

  for (const r of rows) {
    try {
      const unitId = await ensureUnit(r);
      if (!r.lease || !r.tenant) continue;
      if (leasedUnits.has(unitId)) {
        notes.push(`Row ${r.line}: ${r.address.line1} ${r.unit} already has an active lease, so this lease was skipped`);
        continue;
      }
      const tenantId = await ensureTenant(r);
      await createLease(r, unitId, tenantId);
      leasedUnits.add(unitId);
    } catch (e) {
      notes.push(`Row ${r.line}: ${e instanceof FormError ? e.message : friendlyDbError(e instanceof Error ? e.message : String(e))}`);
    }
  }

  revalidatePath("/app", "layout");
  return { created, notes };

  async function ensureUnit(r: ImportRow): Promise<string> {
    const key = propertyKey(r);
    let propertyId = propByKey.get(key);
    if (!propertyId) {
      const { data, error } = await supabase.from("properties").insert({
        workspace_id: workspace.id,
        entity_id: input.entityId,
        name: r.propertyName.slice(0, 120),
        property_type: (unitsPerProperty.get(key) ?? 1) > 1 ? "multi_family" : "single_family",
        address_line1: r.address.line1,
        city: r.address.city,
        state: r.address.state,
        postal_code: r.address.postalCode,
      }).select("id").single();
      if (error) throw error;
      propertyId = data.id as string;
      propByKey.set(key, propertyId);
      created.properties++;
    }
    const unitKey = `${propertyId}|${lower(r.unit)}`;
    const existing = unitByKey.get(unitKey);
    if (existing) {
      if (existing.archived_at) throw new FormError(`unit ${r.unit} at ${r.address.line1} is archived; restore it first`);
      return existing.id;
    }
    const { data, error } = await supabase.from("units").insert({
      workspace_id: workspace.id,
      property_id: propertyId,
      label: r.unit.slice(0, 40),
      bedrooms: r.bedrooms,
      bathrooms: r.bathrooms,
      square_feet: r.squareFeet,
      market_rent_cents: r.marketRentCents ?? r.lease?.rentCents ?? null,
    }).select("id").single();
    if (error) throw error;
    unitByKey.set(unitKey, { id: data.id as string, archived_at: null });
    created.units++;
    return data.id as string;
  }

  async function ensureTenant(r: ImportRow): Promise<string> {
    const t = r.tenant!;
    const found = t.email ? tenantByEmail.get(t.email) : undefined;
    if (found) return found;
    const { data, error } = await supabase.from("tenants").insert({
      workspace_id: workspace.id,
      first_name: t.firstName.slice(0, 80),
      last_name: t.lastName.slice(0, 80),
      email: t.email,
      phone: t.phone?.slice(0, 30) ?? null,
    }).select("id").single();
    if (error) throw error;
    if (t.email) tenantByEmail.set(t.email, data.id as string);
    created.tenants++;
    return data.id as string;
  }

  async function createLease(r: ImportRow, unitId: string, tenantId: string) {
    const l = r.lease!;
    // A lease that starts on or after the billing month is simply new: bill it normally from its start.
    const imported = l.startDate < billingStart;
    const { data: lease, error } = await supabase.from("leases").insert({
      workspace_id: workspace.id,
      unit_id: unitId,
      status: "active",
      start_date: l.startDate,
      end_date: l.endDate,
      rent_cents: l.rentCents,
      rent_due_day: l.dueDay,
      deposit_cents: l.depositCents,
      // Late fees aren't in most exports; owners set them on the lease page.
      late_fee_type: "none",
      late_fee_amount: 0,
      prorate_first_month: !imported,
      billing_start_date: imported ? billingStart : null,
    }).select("id").single();
    if (error) throw error;

    const { error: ltError } = await supabase.from("lease_tenants")
      .insert({ lease_id: lease.id, tenant_id: tenantId, workspace_id: workspace.id, is_primary: true });
    if (ltError) {
      await supabase.from("leases").delete().eq("id", lease.id);
      throw ltError;
    }
    created.leases++;

    if (imported) {
      const { data: unit } = await supabase.from("units").select("property_id, properties!inner(entity_id)").eq("id", unitId).single();
      const ctx: LeaseContext = {
        entityId: (unit!.properties as unknown as { entity_id: string }).entity_id,
        propertyId: unit!.property_id as string,
        unitId,
        leaseId: lease.id as string,
        tenantId,
      };
      const openingDate = addDays(billingStart, -1);
      if (l.depositCents > 0) await postEntry(supabase, importedDepositEntry(ctx, openingDate, l.depositCents));
      if (l.balanceCents !== 0) await postEntry(supabase, importedBalanceEntry(ctx, openingDate, l.balanceCents));
    } else if (l.balanceCents !== 0) {
      notes.push(`Row ${r.line}: the balance column was ignored because the lease starts in or after the first billing month`);
    }
    await syncLease(supabase, lease.id as string, todayIso());
  }
}
