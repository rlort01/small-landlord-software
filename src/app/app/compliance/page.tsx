import { io } from "next/cache";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FEATURES } from "@/lib/features";
import { Suspense } from "react";
import { Badge, Card, EmptyState, PageHeader, Table, Td } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { checkLease, daysUntil, depositReturnDeadline, RULE_LABELS, type StateRule } from "@/lib/compliance";
import { money, shortDate, todayIso } from "@/lib/format";

export default function CompliancePage() {
  if (!FEATURES.stateRules) notFound();
  return (
    <>
      <PageHeader title="State rules" description="Common state rules for deposits and late fees where you own property, checked against your leases. General information, not legal advice." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Rules /></Suspense>
    </>
  );
}

type LeaseRow = {
  id: string; status: string; rent_cents: number; deposit_cents: number; late_fee_type: "none" | "flat" | "percent"; late_fee_amount: number;
  late_fee_grace_days: number; end_date: string | null; move_out_date: string | null; deposit_returned_on: string | null;
  units: { label: string; properties: { name: string; state: string } };
};

async function Rules() {
  const { supabase, workspace } = await requireWorkspace();
  await io();
  const today = todayIso(workspace.time_zone);
  const [{ data: props }, { data: leasesData }, { data: balances }] = await Promise.all([
    supabase.from("properties").select("state").is("archived_at", null),
    supabase.from("leases").select(`id, status, rent_cents, deposit_cents, late_fee_type, late_fee_amount, late_fee_grace_days, end_date, move_out_date, deposit_returned_on,
      units(label, properties(name, state))`).in("status", ["active", "ended"]),
    supabase.from("lease_balances").select("lease_id, deposit_held_cents"),
  ]);
  const states = [...new Set((props ?? []).map((p) => p.state as string))].sort();
  const { data: rulesData } = states.length ? await supabase.from("state_rules").select("*").in("state", states).order("rule_key") : { data: [] };
  const rules = (rulesData ?? []) as StateRule[];
  const leases = (leasesData ?? []) as unknown as LeaseRow[];
  const held = new Map((balances ?? []).map((b) => [b.lease_id, Number(b.deposit_held_cents)]));

  const flagged = leases.filter((l) => l.status === "active").flatMap((l) => checkLease({
    rentCents: l.rent_cents, depositCents: l.deposit_cents, lateFeeType: l.late_fee_type, lateFeeAmount: l.late_fee_amount, graceDays: l.late_fee_grace_days,
  }, rules.filter((r) => r.state === l.units.properties.state)).filter((i) => i.level === "guard").map((i) => ({ l, i })));

  const deadlines = leases.filter((l) => l.status === "ended" && !l.deposit_returned_on && (held.get(l.id) ?? 0) > 0).map((l) => {
    const moveOut = l.move_out_date ?? l.end_date;
    const by = moveOut ? depositReturnDeadline(moveOut, rules.filter((r) => r.state === l.units.properties.state)) : null;
    return { l, by, days: by ? daysUntil(by, today) : null };
  }).sort((a, b) => (a.days ?? 9999) - (b.days ?? 9999));

  return (
    <div className="space-y-6">
      <Card title="Deposits to return">
        <Table head={["Lease", "Held", "Return by", ""]} empty={!deadlines.length && <EmptyState>No deposits waiting to be returned.</EmptyState>}>
          {deadlines.map(({ l, by, days }) => (
            <tr key={l.id}>
              <Td><Link className="hover:underline" href={`/app/leases/${l.id}`}>{l.units.properties.name} · {l.units.label}</Link></Td>
              <Td className="tabular-nums">{money(held.get(l.id))}</Td>
              <Td>{by ? shortDate(by) : "No state deadline on file"}</Td>
              <Td>{days !== null && <Badge tone={days < 0 ? "red" : days <= 7 ? "amber" : "zinc"}>{days < 0 ? `${-days} days overdue` : `${days} days left`}</Badge>}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Active leases outside a state limit">
        <Table head={["Lease", "Rule", "Detail"]} empty={!flagged.length && <EmptyState>No active lease breaks a numeric limit on file.</EmptyState>}>
          {flagged.map(({ l, i }, n) => (
            <tr key={`${l.id}-${n}`}>
              <Td><Link className="hover:underline" href={`/app/leases/${l.id}`}>{l.units.properties.name} · {l.units.label}</Link></Td>
              <Td>{RULE_LABELS[i.ruleKey]}</Td>
              <Td className="text-zinc-600">{i.message}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      {states.map((s) => {
        const rs = rules.filter((r) => r.state === s);
        return (
          <Card key={s} title={`${s} rules`}>
            {!rs.length ? <p className="text-sm text-zinc-500">No state-specific deposit or late-fee rules on file for {s}. Every state still sets a deposit-return deadline; check yours locally.</p> : (
              <ul className="space-y-2 text-sm">
                {rs.map((r) => (
                  <li key={r.rule_key}><span className="font-medium">{RULE_LABELS[r.rule_key]}:</span> {r.summary} <span className="text-xs text-zinc-500">{r.citation}{r.last_reviewed ? ` · reviewed ${shortDate(r.last_reviewed)}` : ""}</span></li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-zinc-500">Cities and counties can add their own rules (rent control, registration, inspections). Verify locally and with an attorney.</p>
          </Card>
        );
      })}
    </div>
  );
}
