import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, type IsoDate } from "../dates";
import { depositReturnDeadline, type StateRule } from "../compliance";
import { shortDate } from "../format";
import { formatCents } from "../money";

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

export interface Notice {
  workspace_id: string; user_id: string; kind: string; title: string; body: string | null; link: string; dedupe_key: string;
}

type LeaseRow = {
  id: string; workspace_id: string; status: string; end_date: string | null; move_out_date: string | null; deposit_returned_on: string | null;
  rent_cents: number; rent_due_day: number; late_fee_grace_days: number;
  units: { label: string; properties: { name: string; state: string } };
  lease_tenants: { tenants: { user_id: string | null; first_name: string } }[];
};

/** How many days late a reminder can still go out, in case a daily run was missed. */
const CATCH_UP_DAYS = 2;

/** True on the day a reminder is due and for a couple of days after. Dedupe keys keep it to one. */
export function reminderDue(today: IsoDate, target: IsoDate): boolean {
  return today >= target && today <= addDays(target, CATCH_UP_DAYS);
}

const daysBetween = (from: IsoDate, to: IsoDate) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const inDays = (n: number) => (n === 0 ? "today" : `in ${n} day${n === 1 ? "" : "s"}`);

const PAGE = 1000;

/** Reads every row: the database returns at most 1,000 per request. A failed read stops the job, so it shows up in the logs. */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) return rows;
  }
}

/** Builds the day's reminders. Dedupe keys make repeated runs harmless. */
export async function buildNotices(db: SupabaseClient, today: IsoDate): Promise<Notice[]> {
  const notices: Notice[] = [];
  const [leases, balances, clearing, members, rules, properties] = await Promise.all([
    readAll<LeaseRow>((a, b) => db.from("leases").select(`id, workspace_id, status, end_date, move_out_date, deposit_returned_on, rent_cents, rent_due_day, late_fee_grace_days,
      units(label, properties(name, state)), lease_tenants(tenants(user_id, first_name))`).in("status", ["active", "ended"]).order("id").range(a, b)),
    readAll<{ lease_id: string; balance_due_cents: number; deposit_held_cents: number }>((a, b) =>
      db.from("lease_balances").select("lease_id, balance_due_cents, deposit_held_cents").order("lease_id").range(a, b)),
    readAll<{ lease_id: string; amount_cents: number }>((a, b) =>
      db.from("payments").select("id, lease_id, amount_cents").eq("status", "processing").order("id").range(a, b)),
    readAll<{ workspace_id: string; user_id: string }>((a, b) =>
      db.from("workspace_members").select("workspace_id, user_id").in("role", ["owner", "admin"]).order("workspace_id").order("user_id").range(a, b)),
    readAll<StateRule>((a, b) => db.from("state_rules").select("*").order("id").range(a, b)),
    readAll<{ id: string; workspace_id: string; name: string; insurance_renewal_date: string }>((a, b) =>
      db.from("properties").select("id, workspace_id, name, insurance_renewal_date").not("insurance_renewal_date", "is", null).order("id").range(a, b)),
  ]);
  const bal = new Map(balances.map((b) => [b.lease_id, b]));
  // Bank payments still clearing: the tenant has paid, so they aren't late.
  const clearingBy = new Map<string, number>();
  for (const p of clearing) clearingBy.set(p.lease_id, (clearingBy.get(p.lease_id) ?? 0) + Number(p.amount_cents));
  const owners = (ws: string) => members.filter((m) => m.workspace_id === ws).map((m) => m.user_id);
  const rulesFor = (state: string) => rules.filter((r) => r.state === state);

  for (const l of leases) {
    const where = `${l.units.properties.name} ${l.units.label}`;
    const tenants = l.lease_tenants.map((lt) => lt.tenants).filter((t) => t.user_id);
    const b = bal.get(l.id);
    const owed = Number(b?.balance_due_cents ?? 0) - (clearingBy.get(l.id) ?? 0);
    if (l.status === "active") {
      const due = nextDueDate(today, l.rent_due_day);
      if (reminderDue(today, addDays(due, -3))) {
        for (const t of tenants) notices.push({ workspace_id: l.workspace_id, user_id: t.user_id!, kind: "rent_due",
          title: `Rent of ${formatCents(l.rent_cents)} is due ${shortDate(due)}`, body: `For ${where}. Pay online in your portal.`,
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
              link: `/app/leases/${l.id}`, dedupe_key: `ending:${l.id}:${days}` });
          }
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
    if (reminderDue(today, addDays(p.insurance_renewal_date, -30))) {
      for (const u of owners(p.workspace_id)) notices.push({ workspace_id: p.workspace_id, user_id: u, kind: "insurance_renewal",
        title: `Insurance for ${p.name} renews ${inDays(daysBetween(today, p.insurance_renewal_date))}`, body: null, link: `/app/properties/${p.id}`, dedupe_key: `insurance:${p.id}:${p.insurance_renewal_date}` });
    }
  }
  return notices;
}
