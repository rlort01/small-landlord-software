import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import type { createClient } from "@/lib/supabase/server";
import { isExpiring, summarize, type RollRow } from "@/lib/dashboard";
import { addDays } from "@/lib/dates";
import { formerTenantsOwing } from "@/lib/former-tenants";
import { money } from "@/lib/format";
import { FEATURES } from "@/lib/features";
import type { SkipMode } from "./history";

type Client = Awaited<ReturnType<typeof createClient>>;
type Input = Record<string, unknown>;
interface SkipTool {
  definition: Anthropic.Beta.BetaTool;
  run: (supabase: Client, input: Input, today: string) => Promise<unknown>;
}

const noInput = { type: "object" as const, properties: {}, additionalProperties: false };
const OPEN = ["new", "scheduled", "in_progress", "waiting"];
const ROLL_COLUMNS = "property_id, property_name, unit_id, unit_label, lease_id, end_date, rent_cents, market_rent_cents, balance_due_cents, deposit_held_cents, is_vacant";

/** Every query below runs as the signed-in user, so row-level security limits it to their own records. */
async function rentRoll(supabase: Client) {
  const { data, error } = await supabase.from("rent_roll").select(ROLL_COLUMNS).returns<RollRow[]>();
  if (error) throw new Error(error.message);
  return data ?? [];
}

async function tenantNames(supabase: Client, leaseIds: string[]) {
  const names = new Map<string, string[]>();
  if (!leaseIds.length) return names;
  const { data } = await supabase.from("lease_tenants").select("lease_id, tenants(first_name, last_name)").in("lease_id", leaseIds);
  for (const row of (data ?? []) as unknown as { lease_id: string; tenants: { first_name: string; last_name: string } }[]) {
    names.set(row.lease_id, [...(names.get(row.lease_id) ?? []), `${row.tenants.first_name} ${row.tenants.last_name}`]);
  }
  return names;
}

const ownerTools: SkipTool[] = [
  {
    definition: {
      name: "portfolio_summary",
      description: "Counts of doors, occupied and vacant units, monthly rent, total owed, deposits held and leases ending within 60 days for the owner's whole portfolio.",
      input_schema: noInput,
    },
    run: async (supabase, _input, today) => {
      const s = summarize(await rentRoll(supabase), today);
      return { ...s, monthlyRent: money(s.monthlyRentCents), balanceDue: money(s.balanceDueCents), depositsHeld: money(s.depositsHeldCents), dashboard: "/app" };
    },
  },
  {
    definition: {
      name: "who_owes_rent",
      description: "Every lease with a balance due right now, including former tenants who moved out owing money: property, unit, tenant names, amount owed and a link to the lease.",
      input_schema: noInput,
    },
    run: async (supabase) => {
      const owed = (await rentRoll(supabase)).filter((r) => Number(r.balance_due_cents) > 0 && r.lease_id);
      const names = await tenantNames(supabase, owed.map((r) => r.lease_id!));
      const current = owed.sort((a, b) => Number(b.balance_due_cents) - Number(a.balance_due_cents)).map((r) => ({
        property: r.property_name, unit: r.unit_label, tenants: names.get(r.lease_id!) ?? [],
        owed: money(Number(r.balance_due_cents)), link: `/app/leases/${r.lease_id}`,
      }));
      const { data: workspace } = await supabase.from("workspaces").select("id").order("created_at").limit(1).maybeSingle();
      const former = workspace ? await formerTenantsOwing(supabase, workspace.id) : [];
      return {
        current,
        former: former.map((f) => ({ place: f.place, movedOut: f.movedOut, tenants: f.tenants.map((t) => t.name), owed: money(f.owedCents), link: `/app/leases/${f.leaseId}` })),
      };
    },
  },
  {
    definition: {
      name: "leases_ending_soon",
      description: "Leases that end within the next 60 days, with tenant names and links.",
      input_schema: noInput,
    },
    run: async (supabase, _input, today) => {
      const rows = (await rentRoll(supabase)).filter((r) => isExpiring(r, today));
      const names = await tenantNames(supabase, rows.map((r) => r.lease_id!));
      return rows.map((r) => ({ property: r.property_name, unit: r.unit_label, ends: r.end_date, tenants: names.get(r.lease_id!) ?? [], link: `/app/leases/${r.lease_id}` }));
    },
  },
  {
    definition: {
      name: "open_maintenance",
      description: "Open maintenance requests (new, scheduled, in progress or waiting) with priority, status, property and a link.",
      input_schema: noInput,
    },
    run: async (supabase) => {
      const { data, error } = await supabase.from("maintenance_requests")
        .select("id, title, priority, status, scheduled_for, created_at, properties(name), units(label)")
        .in("status", OPEN).order("created_at").limit(50);
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => {
        const row = r as unknown as { id: string; title: string; priority: string; status: string; scheduled_for: string | null; created_at: string; properties: { name: string } | null; units: { label: string } | null };
        return { title: row.title, priority: row.priority, status: row.status, scheduledFor: row.scheduled_for, opened: row.created_at.slice(0, 10), property: row.properties?.name, unit: row.units?.label, link: `/app/maintenance/${row.id}` };
      });
    },
  },
  {
    definition: {
      name: "find_tenant",
      description: "Look up the owner's tenants by part of a name. Returns contact details and a link; never ID numbers or dates of birth.",
      input_schema: {
        type: "object", additionalProperties: false, required: ["name"],
        properties: { name: { type: "string", description: "Part of the tenant's first or last name" } },
      },
    },
    run: async (supabase, input) => {
      const q = String(input.name ?? "").replace(/[%_,()]/g, " ").trim().slice(0, 60);
      if (!q) return [];
      const { data, error } = await supabase.from("tenants").select("id, first_name, last_name, email, phone")
        .or(`first_name.ilike.%${q}%,last_name.ilike.%${q}%`).limit(10);
      if (error) throw new Error(error.message);
      return (data ?? []).map((t) => ({ name: `${t.first_name} ${t.last_name}`, email: t.email, phone: t.phone, link: `/app/tenants/${t.id}` }));
    },
  },
  {
    definition: {
      name: "state_rules",
      description: "The state rules SkipPM tracks for a US state (deposit caps, return deadlines, deposit interest, separate accounts, late-fee limits), with citations. General information only.",
      input_schema: {
        type: "object", additionalProperties: false, required: ["state"],
        properties: { state: { type: "string", description: "Two-letter state code, e.g. CA" } },
      },
    },
    run: async (supabase, input) => {
      const state = String(input.state ?? "").toUpperCase().slice(0, 2);
      const { data, error } = await supabase.from("state_rules").select("city, rule_key, value, summary, citation, last_reviewed").eq("state", state);
      if (error) throw new Error(error.message);
      return { state, rules: data ?? [], note: "General information last reviewed on the dates shown. Laws change and cities add rules; verify locally or with a landlord-tenant attorney.", page: "/app/compliance" };
    },
  },
];

/** The resident's own lease ids, so a person who is also an owner never sees owner-side records here. */
async function myLeaseIds(supabase: Client): Promise<string[]> {
  const { data, error } = await supabase.rpc("my_leases");
  if (error) throw new Error(error.message);
  return ((data ?? []) as { lease_id: string }[]).map((l) => l.lease_id);
}

const tenantTools: SkipTool[] = [
  {
    definition: {
      name: "my_lease_and_balance",
      description: "The signed-in resident's leases: address, unit, rent, due day, balance due now, deposit held, and who their landlord is.",
      input_schema: noInput,
    },
    run: async (supabase, _input, today) => {
      const { data, error } = await supabase.rpc("my_leases");
      if (error) throw new Error(error.message);
      return ((data ?? []) as { lease_id: string; status: string; start_date: string; end_date: string | null; rent_cents: number; rent_due_day: number; balance_due_cents: number; deposit_held_cents: number; unit_label: string; property_name: string; address: string; owner_name: string }[])
        .map((l) => ({
          status: l.status, property: l.property_name, unit: l.unit_label, address: l.address, landlord: l.owner_name,
          rent: money(l.rent_cents), rentDueDay: l.rent_due_day, starts: l.start_date, ends: l.end_date,
          balanceDue: money(l.balance_due_cents), depositHeld: money(l.deposit_held_cents), today,
          payLink: "/portal/pay",
        }));
    },
  },
  {
    definition: {
      name: "my_maintenance_requests",
      description: "The resident's maintenance requests with status and scheduled date.",
      input_schema: noInput,
    },
    run: async (supabase) => {
      const { data, error } = await supabase.from("maintenance_requests")
        .select("id, title, status, priority, scheduled_for, created_at").in("lease_id", await myLeaseIds(supabase)).order("created_at", { ascending: false }).limit(20);
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => ({ title: r.title, status: r.status, priority: r.priority, scheduledFor: r.scheduled_for, opened: String(r.created_at).slice(0, 10), link: `/portal/maintenance/${r.id}` }));
    },
  },
  {
    definition: {
      name: "my_payments",
      description: "The resident's recent online payments and their status.",
      input_schema: noInput,
    },
    run: async (supabase, _input, today) => {
      const { data, error } = await supabase.from("payments")
        .select("amount_cents, fee_cents, method, status, created_at, settled_at").in("lease_id", await myLeaseIds(supabase))
        .gte("created_at", addDays(today, -365)).order("created_at", { ascending: false }).limit(24);
      if (error) throw new Error(error.message);
      return (data ?? []).map((p) => ({ amount: money(p.amount_cents), fee: money(p.fee_cents), method: p.method, status: p.status, made: String(p.created_at).slice(0, 10) }));
    },
  },
  {
    definition: {
      name: "my_documents_to_sign",
      description: "Lease documents waiting for the resident's signature, with links.",
      input_schema: noInput,
    },
    run: async (supabase) => {
      const { data, error } = await supabase.from("lease_documents").select("id, title, sent_at").eq("status", "sent").in("lease_id", await myLeaseIds(supabase));
      if (error) throw new Error(error.message);
      return (data ?? []).map((d) => ({ title: d.title, sent: String(d.sent_at ?? "").slice(0, 10), link: `/portal/documents/${d.id}` }));
    },
  },
];

export function toolsFor(mode: SkipMode): SkipTool[] {
  if (mode === "tenant") return tenantTools;
  return FEATURES.stateRules ? ownerTools : ownerTools.filter((t) => t.definition.name !== "state_rules");
}

/** Runs one tool call. Unknown tools and failures come back as error text, never thrown. */
export async function runTool(mode: SkipMode, supabase: Client, name: string, input: unknown, today: string) {
  const tool = toolsFor(mode).find((t) => t.definition.name === name);
  if (!tool) return { content: `Unknown tool: ${name}`, isError: true };
  try {
    const result = await tool.run(supabase, (input && typeof input === "object" ? input : {}) as Input, today);
    return { content: JSON.stringify(result), isError: false };
  } catch (e) {
    return { content: `Could not load that: ${e instanceof Error ? e.message : "unknown error"}`, isError: true };
  }
}
