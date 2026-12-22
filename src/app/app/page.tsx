import Link from "next/link";
import { io } from "next/cache";
import { Suspense } from "react";
import { Badge, ButtonLink, Card, EmptyState, PageHeader, Stat, Table, Td } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { type RollRow, VIEWS, type View, isExpiring, matchesView, parseView, summarize } from "@/lib/dashboard";
import { formerTenantsOwing } from "@/lib/former-tenants";
import { money, shortDate, todayIso } from "@/lib/format";
import { PLAN_DOOR_LIMITS, PLAN_LABELS } from "@/lib/plans";

export default function DashboardPage({ searchParams }: PageProps<"/app">) {
  return (
    <>
      <PageHeader title="Dashboard" description="Your whole portfolio at a glance. Click any number to see what's behind it."
        action={<ButtonLink href="/app/properties">Add a property</ButtonLink>} />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading your portfolio…</p>}>
        <Dashboard searchParams={searchParams} />
      </Suspense>
    </>
  );
}

type TenantLink = { id: string; name: string };

const PRIORITY_RANK: Record<string, number> = { emergency: 0, high: 1, normal: 2, low: 3 };

const link = "hover:underline";
const dash = (params: Record<string, string>) => {
  const q = new URLSearchParams(params).toString();
  return `/app${q ? `?${q}` : ""}#rent-roll`;
};

async function Dashboard({ searchParams }: { searchParams: PageProps<"/app">["searchParams"] }) {
  const sp = await searchParams;
  const view = parseView(sp.view);
  const entityFilter = typeof sp.entity === "string" ? sp.entity : undefined;
  const { supabase, workspace } = await requireWorkspace();
  await io();
  const today = todayIso(workspace.time_zone);
  const year = Number(today.slice(0, 4));

  const [roll, entitiesRes, banksRes, schedRes, billsRes, maintRes, former] = await Promise.all([
    supabase.from("rent_roll")
      .select("entity_id, property_id, property_name, unit_id, unit_label, lease_id, end_date, rent_cents, market_rent_cents, balance_due_cents, deposit_held_cents, is_vacant")
      .order("property_name").order("unit_label").returns<RollRow[]>(),
    supabase.from("entities").select("id, name").is("archived_at", null).order("name"),
    supabase.from("gl_accounts").select("id, entity_id").eq("is_bank_account", true).is("archived_at", null),
    supabase.from("schedule_e_summary").select("entity_id, account_type, amount_cents").eq("tax_year", year),
    supabase.from("bills").select("id, entity_id, payee, amount_cents, due_date").eq("status", "open").order("due_date"),
    supabase.from("maintenance_requests").select("id, title, priority, status, created_at, properties(name), units(label)")
      .in("status", ["new", "scheduled", "in_progress", "waiting"]).order("created_at"),
    formerTenantsOwing(supabase, workspace.id),
  ]);
  if (roll.error) throw new Error(roll.error.message);
  const rows = roll.data ?? [];
  const entities = entitiesRes.data ?? [];
  const entityName = new Map(entities.map((e) => [e.id, e.name]));

  // Tenants on each active lease, for clickable names.
  const leaseIds = rows.map((r) => r.lease_id).filter((id): id is string => !!id);
  const tenantsByLease = new Map<string, TenantLink[]>();
  if (leaseIds.length) {
    const { data } = await supabase.from("lease_tenants")
      .select("lease_id, is_primary, tenants(id, first_name, last_name)").in("lease_id", leaseIds);
    for (const lt of (data ?? []) as unknown as { lease_id: string; is_primary: boolean; tenants: { id: string; first_name: string; last_name: string } }[]) {
      const list = tenantsByLease.get(lt.lease_id) ?? [];
      const t = { id: lt.tenants.id, name: `${lt.tenants.first_name} ${lt.tenants.last_name}` };
      if (lt.is_primary) list.unshift(t); else list.push(t);
      tenantsByLease.set(lt.lease_id, list);
    }
  }

  // Money by owner: cash in bank and net income this year.
  const bankIds = (banksRes.data ?? []).map((b) => b.id);
  const balances = bankIds.length
    ? (await supabase.from("gl_account_balances").select("entity_id, balance_cents").in("gl_account_id", bankIds)).data ?? []
    : [];
  const cashBy = sumBy(balances, (b) => b.entity_id, (b) => Number(b.balance_cents));
  const netBy = sumBy(schedRes.data ?? [], (r) => r.entity_id,
    (r) => (r.account_type === "income" ? 1 : -1) * Number(r.amount_cents));
  const openBills = billsRes.data ?? [];
  const overdueBills = openBills.filter((b) => b.due_date && b.due_date < today);

  const maint = ((maintRes.data ?? []) as unknown as { id: string; title: string; priority: string; status: string; created_at: string; properties: { name: string }; units: { label: string } | null }[])
    .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.created_at.localeCompare(b.created_at));
  const urgent = maint.filter((m) => m.priority === "emergency" || m.priority === "high");
  const s = summarize(rows, today);
  const limit = PLAN_DOOR_LIMITS[workspace.plan];
  const totalCash = sum([...cashBy.values()]);
  const totalNet = sum([...netBy.values()]);
  const unpaidBills = sum(openBills.map((b) => Number(b.amount_cents)));
  const firstEntity = entities[0]?.id;
  const acct = (path: string, entityId = firstEntity) => (entityId ? `${path}?entity=${entityId}` : "/app/entities");

  const visible = rows.filter((r) => matchesView(r, view, today) && (!entityFilter || r.entity_id === entityFilter));
  const tenants = (leaseId: string | null) => (leaseId ? tenantsByLease.get(leaseId) ?? [] : []);
  const owing = rows.filter((r) => Number(r.balance_due_cents) > 0).sort((a, b) => Number(b.balance_due_cents) - Number(a.balance_due_cents));
  const vacant = rows.filter((r) => r.is_vacant);
  const expiring = rows.filter((r) => isExpiring(r, today)).sort((a, b) => (a.end_date ?? "").localeCompare(b.end_date ?? ""));

  return (
    <div className="space-y-6">
      {/* Portfolio KPIs: every tile drills into the matching list. */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Doors" value={`${s.doors} / ${limit}`} hint={`${PLAN_LABELS[workspace.plan]} plan · ${entities.length} owner${entities.length === 1 ? "" : "s"}`} href="/app/properties" />
        <Stat label="Occupancy" value={s.occupancyPct === null ? "—" : `${s.occupancyPct}%`} hint={`${s.occupied} occupied, ${s.vacant} vacant`} href={dash({ view: "vacant" })} />
        <Stat label="Monthly rent" value={money(s.monthlyRentCents)} hint={s.vacantMarketRentCents ? `${money(s.vacantMarketRentCents)} more if vacancies fill` : "Active leases"} href={dash({ view: "occupied" })} />
        <Stat label="Balance due" value={money(s.balanceDueCents)} hint={`${s.owingCount} tenant${s.owingCount === 1 ? "" : "s"} owe · ${money(s.depositsHeldCents)} deposits held`} href={dash({ view: "owed" })} />
        <Stat label="Open maintenance" value={maint.length} hint={urgent.length ? `${urgent.length} urgent` : "Nothing urgent"} href={urgent.length ? "/app/maintenance?filter=emergency" : "/app/maintenance"} />
        <Stat label="Leases ending soon" value={s.expiringCount} hint="Within 60 days" href={dash({ view: "expiring" })} />
        <Stat label="Cash in bank" value={money(totalCash)} hint={`${bankIds.length} account${bankIds.length === 1 ? "" : "s"}`} href={acct("/app/accounting")} />
        <Stat label={`Net income ${year}`} value={money(totalNet)} hint="Income minus expenses, year to date" href={acct("/app/accounting/reports")} />
        <Stat label="Unpaid bills" value={money(unpaidBills)} hint={overdueBills.length ? `${overdueBills.length} overdue` : `${openBills.length} open`} href={acct("/app/accounting/bills", overdueBills[0]?.entity_id ?? openBills[0]?.entity_id ?? firstEntity)} />
      </div>

      {/* What needs attention today. */}
      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-5">
        <AttentionCard title="Maintenance" count={maint.length} href="/app/maintenance" empty="No open requests.">
          {maint.slice(0, 5).map((m) => (
            <li key={m.id} className="flex justify-between gap-2">
              <Link className={link} href={`/app/maintenance/${m.id}`}>{m.title}<span className="text-zinc-500"> · {m.properties.name}{m.units ? ` ${m.units.label}` : ""}</span></Link>
              {(m.priority === "emergency" || m.priority === "high") && <Badge tone={m.priority === "emergency" ? "red" : "amber"}>{m.priority}</Badge>}
            </li>
          ))}
        </AttentionCard>
        <AttentionCard title="Tenants who owe" count={owing.length} href={dash({ view: "owed" })} empty="Nobody owes rent.">
          {owing.slice(0, 5).map((r) => (
            <li key={r.unit_id} className="flex justify-between gap-2">
              <TenantNames list={tenants(r.lease_id)} fallback={`${r.property_name} ${r.unit_label}`} />
              <Link className="tabular-nums text-alert hover:underline" href={`/app/leases/${r.lease_id}`}>{money(r.balance_due_cents)}</Link>
            </li>
          ))}
        </AttentionCard>
        {former.length > 0 && (
          <AttentionCard title="Former tenants who owe" count={former.length} href={`/app/leases/${former[0].leaseId}`} empty="">
            {former.slice(0, 5).map((f) => (
              <li key={f.leaseId} className="flex justify-between gap-2">
                <span><TenantNames list={f.tenants} fallback={f.place} /><span className="text-zinc-500"> · {f.place}, left {shortDate(f.movedOut)}</span></span>
                <Link className="tabular-nums text-alert hover:underline" href={`/app/leases/${f.leaseId}`}>{money(f.owedCents)}</Link>
              </li>
            ))}
          </AttentionCard>
        )}
        <AttentionCard title="Vacant units" count={vacant.length} href={dash({ view: "vacant" })} empty="Every unit is leased.">
          {vacant.slice(0, 5).map((r) => (
            <li key={r.unit_id} className="flex justify-between gap-2">
              <Link className={link} href={`/app/units/${r.unit_id}`}>{r.property_name} · {r.unit_label}</Link>
              <Link className="text-brand-700 hover:underline" href={`/app/leases/new?unit=${r.unit_id}`}>Add lease</Link>
            </li>
          ))}
        </AttentionCard>
        <AttentionCard title="Leases ending soon" count={expiring.length} href={dash({ view: "expiring" })} empty="No leases end in the next 60 days.">
          {expiring.slice(0, 5).map((r) => (
            <li key={r.unit_id} className="flex justify-between gap-2">
              <Link className={link} href={`/app/leases/${r.lease_id}`}>{r.property_name} · {r.unit_label}</Link>
              <span className="text-zinc-500">{shortDate(r.end_date)}</span>
            </li>
          ))}
        </AttentionCard>
        <AttentionCard title="Overdue bills" count={overdueBills.length} href={acct("/app/accounting/bills", overdueBills[0]?.entity_id)} empty="No overdue bills.">
          {overdueBills.slice(0, 5).map((b) => (
            <li key={b.id} className="flex justify-between gap-2">
              <Link className={link} href={acct("/app/accounting/bills", b.entity_id)}>{b.payee}</Link>
              <span className="tabular-nums text-alert">{money(b.amount_cents)}</span>
            </li>
          ))}
        </AttentionCard>
      </div>

      {/* By owner. */}
      {entities.length > 0 && (
        <Card title="By owner">
          <Table head={["Owner", "Doors", "Occupied", "Monthly rent", "Balance due", "Cash in bank", `Net income ${year}`]}>
            {entities.map((e) => {
              const mine = rows.filter((r) => r.entity_id === e.id);
              const es = summarize(mine, today);
              return (
                <tr key={e.id}>
                  <Td><Link className="font-medium hover:underline" href={dash({ entity: e.id })}>{e.name}</Link></Td>
                  <Td><Link className={link} href={dash({ entity: e.id })}>{es.doors}</Link></Td>
                  <Td><Link className={link} href={dash({ entity: e.id, view: "vacant" })}>{es.occupied} of {es.doors}</Link></Td>
                  <Td className="tabular-nums"><Link className={link} href={dash({ entity: e.id, view: "occupied" })}>{money(es.monthlyRentCents)}</Link></Td>
                  <Td className="tabular-nums"><Link className={link} href={dash({ entity: e.id, view: "owed" })}>{money(es.balanceDueCents)}</Link></Td>
                  <Td className="tabular-nums"><Link className={link} href={acct("/app/accounting", e.id)}>{money(cashBy.get(e.id) ?? 0)}</Link></Td>
                  <Td className="tabular-nums"><Link className={link} href={acct("/app/accounting/reports", e.id)}>{money(netBy.get(e.id) ?? 0)}</Link></Td>
                </tr>
              );
            })}
          </Table>
        </Card>
      )}

      {/* Rent roll with drill-down filters. */}
      <section id="rent-roll">
        <Card title={`Rent roll${entityFilter ? ` · ${entityName.get(entityFilter) ?? ""}` : ""}`}>
          <div className="mb-4 flex flex-wrap gap-2 text-sm">
            {(Object.keys(VIEWS) as View[]).map((v) => {
              const n = rows.filter((r) => matchesView(r, v, today) && (!entityFilter || r.entity_id === entityFilter)).length;
              return (
                <Link key={v} href={dash({ ...(entityFilter ? { entity: entityFilter } : {}), ...(v === "all" ? {} : { view: v }) })}
                  className={`rounded-full border px-3 py-1 ${v === view ? "border-brand-700 bg-brand-50 text-brand-800 dark:bg-brand-950 dark:text-brand-200" : "border-zinc-300 text-zinc-600 hover:border-zinc-400 dark:border-zinc-700"}`}>
                  {VIEWS[v]} ({n})
                </Link>
              );
            })}
            {entityFilter && <Link href={dash(view === "all" ? {} : { view })} className="px-2 py-1 text-brand-700 hover:underline">All owners</Link>}
          </div>
          <Table head={["Property", "Unit", "Tenant", "Rent", "Lease ends", "Balance due", "Deposit"]}
            empty={visible.length === 0 && (rows.length === 0
              ? <EmptyState>No units yet. <Link className="underline" href="/app/properties">Add your first property</Link>.</EmptyState>
              : <EmptyState>No units match this filter.</EmptyState>)}>
            {visible.map((r) => (
              <tr key={r.unit_id}>
                <Td><Link className={link} href={`/app/properties/${r.property_id}`}>{r.property_name}</Link></Td>
                <Td><Link className={link} href={`/app/units/${r.unit_id}`}>{r.unit_label}</Link></Td>
                <Td>{r.is_vacant
                  ? <Link href={`/app/leases/new?unit=${r.unit_id}`}><Badge tone="amber">Vacant · add lease</Badge></Link>
                  : <TenantNames list={tenants(r.lease_id)} fallback="—" />}</Td>
                <Td className="tabular-nums">{r.lease_id
                  ? <Link className={link} href={`/app/leases/${r.lease_id}`}>{money(r.rent_cents)}</Link>
                  : <span className="text-zinc-400">{r.market_rent_cents ? `${money(r.market_rent_cents)} market` : "—"}</span>}</Td>
                <Td>{r.lease_id ? <Link className={link} href={`/app/leases/${r.lease_id}`}>{r.end_date ? shortDate(r.end_date) : "Month to month"}</Link> : "—"}</Td>
                <Td className="tabular-nums">{r.lease_id
                  ? <Link href={`/app/leases/${r.lease_id}`} className={link}>{Number(r.balance_due_cents) > 0 ? <Badge tone="red">{money(r.balance_due_cents)}</Badge> : money(r.balance_due_cents)}</Link>
                  : "—"}</Td>
                <Td className="tabular-nums">{r.lease_id ? <Link className={link} href={`/app/leases/${r.lease_id}`}>{money(r.deposit_held_cents)}</Link> : "—"}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      </section>
    </div>
  );
}

function AttentionCard({ title, count, href, empty, children }: { title: string; count: number; href: string; empty: string; children: React.ReactNode }) {
  return (
    <Card>
      <div className="mb-3 flex items-baseline justify-between">
        <Link href={href} className="text-base font-semibold hover:underline">{title}</Link>
        <Link href={href} className={`text-sm tabular-nums ${count ? "text-zinc-900 dark:text-white" : "text-zinc-400"}`}>{count}</Link>
      </div>
      {count === 0 ? <p className="text-sm text-zinc-500">{empty}</p> : <ul className="space-y-2 text-sm">{children}</ul>}
      {count > 5 && <Link href={href} className="mt-3 block text-sm text-brand-700 hover:underline">See all {count}</Link>}
    </Card>
  );
}

function TenantNames({ list, fallback }: { list: TenantLink[]; fallback: string }) {
  if (!list.length) return <span>{fallback}</span>;
  return (
    <span>
      {list.map((t, i) => (
        <span key={t.id}>{i > 0 && ", "}<Link className={link} href={`/app/tenants/${t.id}`}>{t.name}</Link></span>
      ))}
    </span>
  );
}

function sum(values: number[]) {
  return values.reduce((s, v) => s + v, 0);
}

function sumBy<T>(items: T[], key: (t: T) => string, value: (t: T) => number) {
  const m = new Map<string, number>();
  for (const it of items) m.set(key(it), (m.get(key(it)) ?? 0) + value(it));
  return m;
}
