import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, type IsoDate } from "../dates";
import { depositReturnDeadline, type StateRule } from "../compliance";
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

/** Builds the day's reminders. Dedupe keys make repeated runs harmless. */
export async function buildNotices(db: SupabaseClient, today: IsoDate): Promise<Notice[]> {
  const notices: Notice[] = [];
  const [{ data: leases }, { data: balances }, { data: members }, { data: rules }, { data: properties }] = await Promise.all([
    db.from("leases").select(`id, workspace_id, status, end_date, move_out_date, deposit_returned_on, rent_cents, rent_due_day, late_fee_grace_days,
      units(label, properties(name, state)), lease_tenants(tenants(user_id, first_name))`).in("status", ["active", "ended"]),
    db.from("lease_balances").select("lease_id, balance_due_cents, deposit_held_cents"),
    db.from("workspace_members").select("workspace_id, user_id").in("role", ["owner", "admin"]),
    db.from("state_rules").select("*"),
    db.from("properties").select("id, workspace_id, name, insurance_renewal_date").not("insurance_renewal_date", "is", null),
  ]);
  const bal = new Map((balances ?? []).map((b) => [b.lease_id as string, b]));
  const owners = (ws: string) => (members ?? []).filter((m) => m.workspace_id === ws).map((m) => m.user_id as string);
  const rulesFor = (state: string) => ((rules ?? []) as StateRule[]).filter((r) => r.state === state);

  for (const l of (leases ?? []) as unknown as LeaseRow[]) {
    const where = `${l.units.properties.name} ${l.units.label}`;
    const tenants = l.lease_tenants.map((lt) => lt.tenants).filter((t) => t.user_id);
    const b = bal.get(l.id);
    const owed = Number(b?.balance_due_cents ?? 0);
    if (l.status === "active") {
      const due = nextDueDate(today, l.rent_due_day);
      if (addDays(today, 3) === due) {
        for (const t of tenants) notices.push({ workspace_id: l.workspace_id, user_id: t.user_id!, kind: "rent_due",
          title: `Rent of ${formatCents(l.rent_cents)} is due ${due}`, body: `For ${where}. Pay online in your portal; bank payments are free.`,
          link: "/portal/pay", dedupe_key: `rent-due:${l.id}:${due}` });
      }
      const lastDue = currentDueDate(today, l.rent_due_day);
      if (owed > 0 && addDays(lastDue, l.late_fee_grace_days + 1) === today) {
        for (const t of tenants) notices.push({ workspace_id: l.workspace_id, user_id: t.user_id!, kind: "rent_late",
          title: `Your rent is past due: ${formatCents(owed)}`, body: `For ${where}. Please pay as soon as you can.`, link: "/portal/pay", dedupe_key: `late:${l.id}:${lastDue}` });
        for (const u of owners(l.workspace_id)) notices.push({ workspace_id: l.workspace_id, user_id: u, kind: "rent_late",
          title: `${where} is past due: ${formatCents(owed)}`, body: null, link: `/app/leases/${l.id}`, dedupe_key: `late:${l.id}:${lastDue}` });
      }
      if (l.end_date) {
        for (const days of [60, 30]) {
          if (addDays(today, days) === l.end_date) {
            for (const u of owners(l.workspace_id)) notices.push({ workspace_id: l.workspace_id, user_id: u, kind: "lease_ending",
              title: `Lease at ${where} ends in ${days} days`, body: "Renew, send a non-renewal notice, or plan the turnover. Check your state's notice rules.",
              link: `/app/leases/${l.id}`, dedupe_key: `ending:${l.id}:${days}` });
          }
        }
      }
    } else {
      const moveOut = l.move_out_date ?? l.end_date;
      const deadline = moveOut ? depositReturnDeadline(moveOut, rulesFor(l.units.properties.state)) : null;
      if (deadline && !l.deposit_returned_on && Number(b?.deposit_held_cents ?? 0) > 0) {
        for (const days of [7, 1]) {
          if (addDays(today, days) === deadline) {
            for (const u of owners(l.workspace_id)) notices.push({ workspace_id: l.workspace_id, user_id: u, kind: "deposit_deadline",
              title: `Deposit for ${where} is due back in ${days} day${days === 1 ? "" : "s"}`, body: `${l.units.properties.state} deadline: ${deadline}.`,
              link: `/app/leases/${l.id}`, dedupe_key: `deposit:${l.id}:${days}` });
          }
        }
      }
    }
  }
  for (const p of properties ?? []) {
    if (addDays(today, 30) === p.insurance_renewal_date) {
      for (const u of owners(p.workspace_id)) notices.push({ workspace_id: p.workspace_id, user_id: u, kind: "insurance_renewal",
        title: `Insurance for ${p.name} renews in 30 days`, body: null, link: `/app/properties/${p.id}`, dedupe_key: `insurance:${p.id}:${p.insurance_renewal_date}` });
    }
  }
  return notices;
}
