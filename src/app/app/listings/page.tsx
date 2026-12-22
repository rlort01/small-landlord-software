import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, EmptyState, Field, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { createListing } from "@/lib/actions/listings";
import { requireWorkspace } from "@/lib/auth";
import { money, shortDate } from "@/lib/format";

export default function ListingsPage() {
  return (
    <>
      <PageHeader title="Listings" description="Advertise a vacancy with photos and a shareable page. Renters ask questions, book showings and apply from it." />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Your listings" className="lg:col-span-2">
          <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><ListingList /></Suspense>
        </Card>
        <Card title="New listing">
          <Suspense><NewListing /></Suspense>
        </Card>
      </div>
    </>
  );
}

const listingTone = (s: string) => (s === "published" ? "green" : s === "closed" ? "zinc" : "amber") as "green" | "zinc" | "amber";
const STATUS: Record<string, string> = { draft: "Draft", published: "Live", closed: "Closed" };

async function ListingList() {
  const { supabase, workspace } = await requireWorkspace();
  const { data, error } = await supabase.from("listings")
    .select("id, title, status, rent_cents, created_at, published_at, units(label), properties(name), listing_leads(id, status)")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (
    <Table head={["Listing", "Unit", "Rent", "Leads", "Status"]} empty={!data?.length && <EmptyState>No listings yet. Create one for a vacant unit.</EmptyState>}>
      {(data ?? []).map((l) => {
        const leads = l.listing_leads as unknown as { status: string }[];
        const fresh = leads.filter((x) => x.status === "new").length;
        return (
          <tr key={l.id}>
            <Td><Link href={`/app/listings/${l.id}`} className="font-medium hover:underline">{l.title}</Link>
              <div className="text-xs text-zinc-500">{l.published_at ? `Live since ${shortDate(l.published_at, workspace.time_zone)}` : `Created ${shortDate(l.created_at, workspace.time_zone)}`}</div></Td>
            <Td>{(l.properties as unknown as { name: string }).name} · {(l.units as unknown as { label: string }).label}</Td>
            <Td>{money(l.rent_cents)}</Td>
            <Td>{leads.length}{fresh ? <span className="ml-1"><Badge tone="amber">{fresh} new</Badge></span> : null}</Td>
            <Td><Badge tone={listingTone(l.status)}>{STATUS[l.status]}</Badge></Td>
          </tr>
        );
      })}
    </Table>
  );
}

async function NewListing() {
  const { supabase } = await requireWorkspace();
  const { data: units } = await supabase.from("rent_roll").select("unit_id, unit_label, property_name, is_vacant").order("property_name");
  if (!units?.length) return <p className="text-sm text-zinc-500">Add a property and unit first.</p>;
  const sorted = [...units].sort((a, b) => Number(b.is_vacant) - Number(a.is_vacant));
  return (
    <ActionForm action={createListing} submitLabel="Create listing">
      <Field label="Unit">
        <Select name="unit_id" required>
          {sorted.map((u) => <option key={u.unit_id} value={u.unit_id}>{u.property_name} · {u.unit_label}{u.is_vacant ? " (vacant)" : ""}</option>)}
        </Select>
      </Field>
      <Field label="Asking rent" hint="Defaults to the unit's market rent."><Input name="rent" inputMode="decimal" placeholder="1,650" /></Field>
      <Field label="Headline (optional)"><Input name="title" maxLength={120} placeholder="Sunny 2BR with parking near downtown" /></Field>
    </ActionForm>
  );
}
