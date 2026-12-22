import type { SupabaseClient } from "@supabase/supabase-js";
import { accountZones } from "../account-zones";
import { addDays, type IsoDate } from "../dates";
import { depositReturnDeadline, type StateRule } from "../compliance";
import { shortDate, todayIso } from "../format";
import { recurringChargesThrough, rentChargesThrough } from "../leases/charges";
import { formatCents } from "../money";
import type { NewNotice } from "../notify";
import { type PaymentMethod, totalCharged } from "../payments";
import { readAll } from "../read-all";
import { LEASE_TERMS, type LeaseRow as BilledLease, toLease } from "./lease-charges";

/** The next rent due date on or after a day (due days run 1 to 28). */
export function nextDueDate(today: IsoDate, dueDay: number): IsoDate {
  const [y, m, d] = today.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d <= dueDay) return `${y}-${pad(m)}-${pad(dueDay)}`;
  const [ny, nm] = m === 12 ? [y + 1, 1] : [y, m + 1];
  return `${ny}-${pad(nm)}-${pad(dueDay)}`;
}

/** The due date of the current period (on or before today). */
export function currentDueDate(today: IsoDate, dueDay: number): IsoDate {
  const [y, m, d] = today.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d >= dueDay) return `${y}-${pad(m)}-${pad(dueDay)}`;
  const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
  return `${py}-${pad(pm)}-${pad(dueDay)}`;
}

type LeaseRow = Omit<BilledLease, "units" | "lease_tenants"> & {
  deposit_returned_on: string | null;
  units: BilledLease["units"] & { label: string; properties: { name: string; state: string; entities: { ach_fee_to_tenant: boolean } } };
  lease_tenants: (BilledLease["lease_tenants"][number] & { tenants: { user_id: string | null } })[];
};

/** How many days late a reminder can still go out, in case a daily run was missed. */
const CATCH_UP_DAYS = 2;

/** True on the day a reminder is due and for a couple of days after. Dedupe keys keep it to one. */
export function reminderDue(today: IsoDate, target: IsoDate): boolean {
  return today >= target && today <= addDays(target, CATCH_UP_DAYS);
}

const daysBetween = (from: IsoDate, to: IsoDate) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const inDays = (n: number) => (n === 0 ? "today" : `in ${n} day${n === 1 ? "" : "s"}`);

/** Rent and monthly extras that will be charged on a day. A month already billed, before the due day was moved, is left out. */
async function dueOn(db: SupabaseClient, lease: LeaseRow, due: IsoDate): Promise<number> {
  const { terms } = toLease(lease);
  const charges = [...rentChargesThrough(terms, due), ...recurringChargesThrough(terms, due)].filter((c) => c.dueDate === due);
  if (!charges.length) return 0;
  const { data, error } = await db.from("lease_ledger").select("idempotency_key").eq("lease_id", lease.id).in("idempotency_key", charges.map((c) => c.idempotencyKey));
  if (error) throw new Error(error.message);
  const billed = new Set(data.map((d) => d.idempotency_key));
  return charges.reduce((s, c) => s + (billed.has(c.idempotencyKey) ? 0 : c.amountCents), 0);
}

/** Builds the day's reminders, dated in each account's own time zone. Dedupe keys make repeated runs harmless. */
export async function buildNotices(db: SupabaseClient, now = new Date()): Promise<NewNotice[]> {
  const notices: NewNotice[] = [];
  const [leases, balances, clearing, members, rules, properties, autopays, zoneOf] = await Promise.all([
    readAll<LeaseRow>((a, b) => db.from("leases").select(`${LEASE_TERMS}, deposit_returned_on,
      units!inner(label, property_id, properties!inner(name, state, entity_id, entities!inner(ach_fee_to_tenant))),
      lease_tenants(tenant_id, is_primary, tenants(user_id))`).in("status", ["active", "ended"]).order("id").range(a, b)),
    readAll<{ lease_id: string; balance_due_cents: number; deposit_held_cents: number }>((a, b) =>
      db.from("lease_balances").select("lease_id, balance_due_cents, deposit_held_cents").order("lease_id").range(a, b)),
    readAll<{ lease_id: string; amount_cents: number }>((a, b) =>
      db.from("payments").select("id, lease_id, amount_cents").eq("status", "processing").order("id").range(a, b)),
    readAll<{ workspace_id: string; user_id: string }>((a, b) =>
      db.from("workspace_members").select("workspace_id, user_id").in("role", ["owner", "admin"]).order("workspace_id").order("user_id").range(a, b)),
    readAll<StateRule>((a, b) => db.from("state_rules").select("*").order("id").range(a, b)),
    readAll<{ id: string; workspace_id: string; name: string; insurance_renewal_date: string }>((a, b) =>
      db.from("properties").select("id, workspace_id, name, insurance_renewal_date").not("insurance_renewal_date", "is", null).order("id").range(a, b)),
    readAll<{ lease_id: string; method: PaymentMethod; provider: string; max_cents: number }>((a, b) =>
      db.from("autopay_enrollments").select("id, lease_id, method, provider, max_cents").eq("status", "active").order("id").range(a, b)),
    accountZones(db),
  ]);
  const bal = new Map(balances.map((b) => [b.lease_id, b]));
  // Bank payments still clearing: the tenant has paid, so they aren't late.
  const clearingBy = new Map<string, number>();
  for (const p of clearing) clearingBy.set(p.lease_id, (clearingBy.get(p.lease_id) ?? 0) + Number(p.amount_cents));
  const owners = (ws: string) => members.filter((m) => m.workspace_id === ws).map((m) => m.user_id);
  const rulesFor = (state: string) => rules.filter((r) => r.state === state);

  const autopayBy = new Map(autopays.map((a) => [a.lease_id, a]));

  for (const l of leases) {
    const today = todayIso(zoneOf(l.workspace_id), now);
    const where = `${l.units.properties.name} ${l.units.label}`;
    const tenants = l.lease_tenants.map((lt) => lt.tenants).filter((t) => t.user_id);
    const b = bal.get(l.id);
    const owed = Number(b?.balance_due_cents ?? 0) - (clearingBy.get(l.id) ?? 0);
    if (l.status === "active") {
      const due = nextDueDate(today, l.rent_due_day);
      const upcoming = reminderDue(today, addDays(due, -3)) ? await dueOn(db, l, due) : 0;
      const autopay = autopayBy.get(l.id);
      // Nothing to say when no rent is coming (the lease stops at its end date) or a credit covers it.
      // Autopay still collects an unpaid balance on that day.
      if (reminderDue(today, addDays(due, -3)) && (upcoming > 0 || autopay) && owed + upcoming > 0) {
        const total = autopay && totalCharged(owed + upcoming, autopay.method, {
          achFeeToTenant: autopay.provider === "stripe" && l.units.properties.entities.ach_fee_to_tenant,
        }).total;
        const overLimit = autopay && total && total > Number(autopay.max_cents);
        for (const t of tenants) notices.push({ workspace_id: l.workspace_id, user_id: t.user_id!, kind: "rent_due",
          title: overLimit ? `${formatCents(total)} is due ${shortDate(due)}, over your autopay limit` : total ? `Autopay will charge ${formatCents(total)} on ${shortDate(due)}` : `Rent of ${formatCents(upcoming)} is due ${shortDate(due)}`,
          body: `For ${where}. ${overLimit ? `Autopay won't run because the limit is ${formatCents(autopay.max_cents)}. Pay online, or set autopay up again with a higher limit.` : total ? "The amount can change if charges or payments are added before then." : "Pay online in your portal."}`,
          link: "/portal/pay", dedupe_key: `rent-due:${l.id}:${due}` });
      }
      const lastDue = currentDueDate(today, l.rent_due_day);
      if (owed > 0 && reminderDue(today, addDays(lastDue, l.late_fee_grace_days + 1))) {
        for (const t of tenants) notices.push({ workspace_id: l.workspace_id, user_id: t.user_id!, kind: "rent_late",
          title: `Your rent is past due: ${formatCents(owed)}`, body: `For ${where}. Please pay as soon as you can.`, link: "/portal/pay", dedupe_key: `late:${l.id}:${lastDue}` });
        for (const u of owners(l.workspace_id)) notices.push({ workspace_id: l.workspace_id, user_id: u, kind: "rent_late",
          title: `${where} is past due: ${formatCents(owed)}`, body: null, link: `/app/leases/${l.id}`, dedupe_key: `late:${l.id}:${lastDue}` });
      }
      if (l.end_date) {
        for (const days of [60, 30]) {
          if (reminderDue(today, addDays(l.end_date, -days))) {
            for (const u of owners(l.workspace_id)) notices.push({ workspace_id: l.workspace_id, user_id: u, kind: "lease_ending",
              title: `Lease at ${where} ends ${inDays(daysBetween(today, l.end_date))}`, body: "Renew, send a non-renewal notice, or plan the turnover. Check your state's notice rules.",
              link: `/app/leases/${l.id}`, dedupe_key: `ending:${l.id}:${l.end_date}:${days}` });
          }
        }
        if (reminderDue(today, addDays(l.end_date, 1))) {
          for (const u of owners(l.workspace_id)) notices.push({ workspace_id: l.workspace_id, user_id: u, kind: "lease_ending",
            title: `The lease at ${where} passed its end date`,
            body: l.after_end === "month_to_month"
              ? "Rent is still billed month to month until you renew the lease or end it."
              : "Rent is no longer billed. Renew the lease to keep billing, or end it if the tenant has moved out.",
            link: `/app/leases/${l.id}`, dedupe_key: `ended:${l.id}:${l.end_date}` });
        }
      }
    } else {
      const moveOut = l.move_out_date ?? l.end_date;
      const deadline = moveOut ? depositReturnDeadline(moveOut, rulesFor(l.units.properties.state)) : null;
      if (deadline && !l.deposit_returned_on && Number(b?.deposit_held_cents ?? 0) > 0) {
        for (const days of [7, 1]) {
          if (today <= deadline && reminderDue(today, addDays(deadline, -days))) {
            for (const u of owners(l.workspace_id)) notices.push({ workspace_id: l.workspace_id, user_id: u, kind: "deposit_deadline",
              title: `Deposit for ${where} is due back ${inDays(daysBetween(today, deadline))}`, body: `${l.units.properties.state} deadline: ${shortDate(deadline)}.`,
              link: `/app/leases/${l.id}`, dedupe_key: `deposit:${l.id}:${days}` });
          }
        }
      }
    }
  }
  for (const p of properties) {
    const today = todayIso(zoneOf(p.workspace_id), now);
    if (reminderDue(today, addDays(p.insurance_renewal_date, -30))) {
      for (const u of owners(p.workspace_id)) notices.push({ workspace_id: p.workspace_id, user_id: u, kind: "insurance_renewal",
        title: `Insurance for ${p.name} renews ${inDays(daysBetween(today, p.insurance_renewal_date))}`, body: null, link: `/app/properties/${p.id}`, dedupe_key: `insurance:${p.id}:${p.insurance_renewal_date}` });
    }
  }
  return notices;
}
