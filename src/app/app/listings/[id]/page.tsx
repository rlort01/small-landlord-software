import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { CopyButton } from "@/components/copy-button";
import { ListingDescription } from "@/components/listing-description";
import { ListingPhotoUploader } from "@/components/listing-photo-uploader";
import { SmallActionButton } from "@/components/small-action";
import { Badge, Card, EmptyState, Field, Input, PageHeader, Select, Textarea } from "@/components/ui";
import {
  addShowingSlots, cancelShowingSlot, deleteListing, inviteLeadToApply, makeCoverPhoto, removeListingPhoto,
  saveListing, setListingStatus, updateLead,
} from "@/lib/actions/listings";
import { requireWorkspace } from "@/lib/auth";
import { appUrl } from "@/lib/integrations/email";
import { money, shortDate } from "@/lib/format";
import { LEAD_STATUS_LABEL, SHOWING_STATUS_LABEL, daysFromNow, isFuture, listingPhotoUrl, listingShareText, showingTime, stateTimeZone } from "@/lib/listings";

export default function ListingPage({ params }: PageProps<"/app/listings/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Listing params={params} />
    </Suspense>
  );
}

const centsToInput = (c: number | null) => (c == null ? "" : (c / 100).toFixed(2).replace(/\.00$/, ""));

async function Listing({ params }: { params: PageProps<"/app/listings/[id]">["params"] }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase, workspace } = await requireWorkspace();
  const { data: l } = await supabase.from("listings")
    .select(`id, slug, status, title, description, rent_cents, deposit_cents, available_on, lease_terms, pets_policy, amenities,
             show_street_address, syndicate, prescreen_questions, published_at, application_link_id,
             units(label, bedrooms, bathrooms), properties(name, city, state)`)
    .eq("id", id).maybeSingle();
  if (!l) notFound();
  const [{ data: photos }, { data: slots }, { data: leads }] = await Promise.all([
    supabase.from("listing_photos").select("id, storage_path").eq("listing_id", id).order("sort_order").order("created_at"),
    supabase.from("showing_slots").select("id, starts_at, duration_minutes, capacity, canceled_at, listing_leads(id, name, showing_status)")
      .eq("listing_id", id).gte("starts_at", daysFromNow(-7)).order("starts_at"),
    supabase.from("listing_leads").select("id, name, email, phone, message, answers, desired_move_in, status, showing_status, owner_notes, created_at, source, showing_slots(starts_at)")
      .eq("listing_id", id).order("created_at", { ascending: false }),
  ]);
  const u = l.units as unknown as { label: string; bedrooms: number | null; bathrooms: number | null };
  const p = l.properties as unknown as { name: string; city: string; state: string };
  const tz = stateTimeZone(p.state);
  const url = `${appUrl()}/rent/${l.slug}`;
  const share = listingShareText({ ...l, bedrooms: u.bedrooms, bathrooms: u.bathrooms, city: p.city, state: p.state }, url, money);
  const statusLabel = l.status === "published" ? "Live" : l.status === "closed" ? "Closed" : "Draft";

  return (
    <>
      <PageHeader title={l.title} description={`${p.name} · ${u.label} · ${money(l.rent_cents)}/month`}
        action={<div className="flex items-center gap-3"><Badge tone={l.status === "published" ? "green" : l.status === "closed" ? "zinc" : "amber"}>{statusLabel}</Badge>
          <Link href="/app/listings" className="text-sm text-brand-700 hover:underline">All listings</Link></div>} />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Details">
            <ActionForm action={saveListing} submitLabel="Save listing">
              <input type="hidden" name="id" value={l.id} />
              <Field label="Headline"><Input name="title" required maxLength={120} defaultValue={l.title} /></Field>
              <ListingDescription listingId={l.id} initial={l.description ?? ""} />
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Rent / month"><Input name="rent" required inputMode="decimal" defaultValue={centsToInput(l.rent_cents)} /></Field>
                <Field label="Deposit"><Input name="deposit" inputMode="decimal" defaultValue={centsToInput(l.deposit_cents)} /></Field>
                <Field label="Available"><Input name="available_on" type="date" defaultValue={l.available_on ?? ""} /></Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Lease terms"><Input name="lease_terms" maxLength={200} defaultValue={l.lease_terms ?? ""} placeholder="12 months, month-to-month after" /></Field>
                <Field label="Pets"><Input name="pets_policy" maxLength={200} defaultValue={l.pets_policy ?? ""} placeholder="Cats OK, dogs under 40 lb with deposit" /></Field>
              </div>
              <Field label="Amenities" hint="One per line or separated by commas.">
                <Textarea name="amenities" rows={3} defaultValue={(l.amenities as string[]).join(", ")} placeholder="Washer/dryer, Off-street parking, Central air" />
              </Field>
              <Field label="Pre-screen questions" hint="Up to 10, one per line. Every inquiry must answer them. Ask about the rental (move-in date, occupants, pets, smoking), never about protected traits.">
                <Textarea name="questions" rows={4} defaultValue={(l.prescreen_questions as string[]).join("\n")} />
              </Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="show_street_address" defaultChecked={l.show_street_address} /> Show the street address on the listing</label>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="syndicate" defaultChecked={l.syndicate} className="mt-1" />
                <span>Advertise on Zillow, Trulia and HotPads while published{!process.env.ZILLOW_FEED_KEY && <span className="block text-xs text-zinc-500">Coming soon: we&apos;re finishing approval with Zillow. Checked listings go out as soon as it&apos;s live. Renters&apos; replies arrive here as leads.</span>}</span>
              </label>
            </ActionForm>
          </Card>

          <Card title="Photos">
            <p className="mb-3 text-sm text-zinc-500">The first photo is the cover. Photos are public once the listing is live.</p>
            {!!photos?.length && (
              <ul className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {photos.map((ph, i) => (
                  <li key={ph.id} className="space-y-1">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={listingPhotoUrl(ph.storage_path)} alt="" className="aspect-[4/3] w-full rounded-md object-cover" />
                    <div className="flex gap-3">
                      {i > 0 && <SmallActionButton action={makeCoverPhoto} id={ph.id} label="Make cover" />}
                      <SmallActionButton action={removeListingPhoto} id={ph.id} label="Remove" />
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <ListingPhotoUploader workspaceId={workspace.id} listingId={l.id} />
          </Card>

          <Card title={`Leads (${leads?.length ?? 0})`}>
            {!leads?.length ? <EmptyState>No inquiries yet. Share the listing link to start getting them.</EmptyState> : (
              <ul className="divide-y divide-line">
                {leads.map((lead) => {
                  const slot = lead.showing_slots as unknown as { starts_at: string } | null;
                  return (
                    <li key={lead.id} className="space-y-2 py-4">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="font-medium">{lead.name}{lead.source === "zillow" && <span className="ml-1 rounded bg-sky-50 px-1.5 py-0.5 text-xs font-medium text-sky-800">Zillow</span>} <span className="text-sm font-normal text-zinc-500">· <a className="hover:underline" href={`mailto:${lead.email}`}>{lead.email}</a>{lead.phone ? ` · ${lead.phone}` : ""}</span></p>
                        <span className="text-xs text-zinc-500">{shortDate(lead.created_at, workspace.time_zone)}</span>
                      </div>
                      {slot && <p className="text-sm">Showing: {showingTime(slot.starts_at, tz)} · <Badge tone={lead.showing_status === "booked" ? "green" : "zinc"}>{SHOWING_STATUS_LABEL[lead.showing_status]}</Badge></p>}
                      {lead.desired_move_in && <p className="text-sm text-zinc-600">Move-in: {shortDate(lead.desired_move_in)}</p>}
                      {lead.message && <p className="whitespace-pre-wrap text-sm">{lead.message}</p>}
                      {!!(lead.answers as { q: string; a: string }[]).length && (
                        <dl className="space-y-1 rounded-md bg-tan p-2 text-sm dark:bg-zinc-900">
                          {(lead.answers as { q: string; a: string }[]).map((a, i) => <div key={i}><dt className="text-zinc-500">{a.q}</dt><dd>{a.a}</dd></div>)}
                        </dl>
                      )}
                      <div className="flex flex-wrap items-end gap-3">
                        <ActionForm action={updateLead} submitLabel="Update" className="flex flex-wrap items-end gap-2">
                          <input type="hidden" name="id" value={lead.id} />
                          <Select name="status" defaultValue={lead.status} aria-label="Lead status">
                            {Object.entries(LEAD_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                          </Select>
                          {slot && (
                            <Select name="showing_status" defaultValue={lead.showing_status} aria-label="Showing">
                              {["booked", "attended", "no_show", "canceled"].map((k) => <option key={k} value={k}>{SHOWING_STATUS_LABEL[k]}</option>)}
                            </Select>
                          )}
                        </ActionForm>
                        {l.status === "published" && <SmallActionButton action={inviteLeadToApply} id={lead.id} label="Email application link" />}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Publish">
            {l.status === "published" ? (
              <div className="space-y-3 text-sm">
                <p>Your listing is live at:</p>
                <p className="break-all rounded-md bg-tan px-2 py-1 font-mono text-xs dark:bg-zinc-900">{url}</p>
                <div className="flex gap-2"><CopyButton value={url} /><a href={url} target="_blank" className="text-xs font-medium text-brand-700 hover:underline">View</a></div>
                <ActionForm action={setListingStatus} submitLabel="Close listing">
                  <input type="hidden" name="id" value={l.id} /><input type="hidden" name="status" value="closed" />
                  <label className="flex items-center gap-2"><input type="checkbox" name="close_applications" defaultChecked /> Also stop taking applications</label>
                </ActionForm>
              </div>
            ) : (
              <div className="space-y-3 text-sm">
                <p className="text-zinc-600">{l.status === "closed" ? "This listing is closed and hidden from renters." : "Draft listings are only visible to you."} Publishing also opens an application link for this unit.</p>
                <ActionForm action={setListingStatus} submitLabel={l.status === "closed" ? "Reopen listing" : "Publish listing"}>
                  <input type="hidden" name="id" value={l.id} /><input type="hidden" name="status" value="published" />
                </ActionForm>
              </div>
            )}
          </Card>

          <Card title="Advertise it">
            <p className="mb-2 text-sm text-zinc-600">Paste this into Facebook Marketplace, Craigslist, Nextdoor or a yard sign QR code. Renters land on your listing page.</p>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-tan p-2 text-xs dark:bg-zinc-900">{share}</pre>
            <div className="mt-2"><CopyButton value={share} label="Copy ad text" /></div>
            <p className="mt-3 text-xs text-zinc-500">Automatic posting to Zillow, Apartments.com and similar sites is coming later.</p>
          </Card>

          <Card title="Showing times">
            <p className="mb-3 text-xs text-zinc-500">Times are in the property&apos;s local time ({tz.replace("America/", "").replace("_", " ")}). Renters pick an open time when they ask about the listing.</p>
            {!!slots?.length && (
              <ul className="mb-4 space-y-2 text-sm">
                {slots.map((s) => {
                  const booked = (s.listing_leads as unknown as { name: string; showing_status: string }[]).filter((x) => x.showing_status === "booked");
                  return (
                    <li key={s.id} className={s.canceled_at ? "text-zinc-400 line-through" : ""}>
                      <div className="flex items-center justify-between gap-2">
                        <span>{showingTime(s.starts_at, tz)} · {s.duration_minutes} min</span>
                        {!s.canceled_at && isFuture(s.starts_at) && <SmallActionButton action={cancelShowingSlot} id={s.id} label="Cancel" />}
                      </div>
                      <p className="text-xs text-zinc-500">{booked.length ? `Booked: ${booked.map((b) => b.name).join(", ")}` : `Open (${s.capacity} spot${s.capacity === 1 ? "" : "s"})`}</p>
                    </li>
                  );
                })}
              </ul>
            )}
            <ActionForm action={addShowingSlots} submitLabel="Add times">
              <input type="hidden" name="listing_id" value={l.id} />
              <Field label="First time"><Input name="starts_at" type="datetime-local" required /></Field>
              <div className="grid grid-cols-3 gap-2">
                <Field label="Minutes"><Input name="duration" type="number" min={10} max={240} defaultValue={30} /></Field>
                <Field label="Back to back"><Input name="count" type="number" min={1} max={16} defaultValue={1} /></Field>
                <Field label="Per slot"><Input name="capacity" type="number" min={1} max={20} defaultValue={1} /></Field>
              </div>
            </ActionForm>
          </Card>

          <Card title="Remove">
            <ActionForm action={deleteListing} submitLabel="Delete listing">
              <input type="hidden" name="id" value={l.id} />
              <p className="text-sm text-zinc-500">Deletes the listing, its photos, showing times and leads. Applications stay.</p>
            </ActionForm>
          </Card>
        </div>
      </div>
    </>
  );
}
