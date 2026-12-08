import type { SupabaseClient } from "@supabase/supabase-js";
import Link from "next/link";
import { Badge, ButtonLink, Card, EmptyState } from "@/components/ui";
import { shortDate } from "@/lib/format";
import { INSPECTION_KINDS } from "@/lib/inspections";

/** Recent inspections for a property or unit, with a button to start one. */
export async function InspectionsCard({ supabase, propertyId, unitId }: { supabase: SupabaseClient; propertyId: string; unitId?: string }) {
  let q = supabase.from("inspections").select("id, kind, status, inspection_date, units(label)").eq("property_id", propertyId);
  if (unitId) q = q.eq("unit_id", unitId);
  const { data } = await q.order("inspection_date", { ascending: false }).limit(5);
  const rows = (data ?? []) as unknown as { id: string; kind: keyof typeof INSPECTION_KINDS; status: string; inspection_date: string; units: { label: string } | null }[];
  const start = unitId ? `/app/inspections?unit=${unitId}` : `/app/inspections?property=${propertyId}`;
  return (
    <Card title="Inspections">
      {rows.length ? (
        <ul className="mb-4 divide-y divide-zinc-100 text-sm dark:divide-zinc-900">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between py-2">
              <Link href={`/app/inspections/${r.id}`} className="hover:underline">
                {shortDate(r.inspection_date)} · {INSPECTION_KINDS[r.kind]}{!unitId && r.units ? ` · ${r.units.label}` : ""}
              </Link>
              {r.status === "completed" ? <Badge tone="green">Completed</Badge> : <Badge tone="amber">In progress</Badge>}
            </li>
          ))}
        </ul>
      ) : <EmptyState>No inspections yet.</EmptyState>}
      <ButtonLink href={start} variant="secondary">Start an inspection</ButtonLink>
    </Card>
  );
}
