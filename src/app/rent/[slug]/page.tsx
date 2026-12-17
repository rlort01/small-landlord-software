import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Captcha } from "@/components/captcha";
import { SkipLogo } from "@/components/brand";
import { Card, Field, Input, Select, Textarea } from "@/components/ui";
import { submitInquiry } from "@/lib/actions/listings";
import { FAIR_HOUSING_NOTE } from "@/lib/applications";
import { createClient } from "@/lib/supabase/server";
import { money, shortDate } from "@/lib/format";
import { type PublicListing, listingPhotoUrl, showingTime, stateTimeZone } from "@/lib/listings";

export const metadata = { title: "Rental listing" };

export default function RentPage({ params }: PageProps<"/rent/[slug]">) {
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6">
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <ListingView params={params} />
      </Suspense>
      <p className="mt-10 flex items-center justify-center gap-2 text-xs text-zinc-500">Listed with <SkipLogo size={14} /></p>
    </main>
  );
}

async function ListingView({ params }: { params: PageProps<"/rent/[slug]">["params"] }) {
  const { slug } = await params;
  if (!/^[0-9a-f]{12}$/.test(slug)) notFound();
  const supabase = await createClient();
  const { data } = await supabase.rpc("listing_public", { p_slug: slug });
  if (!data) notFound();
  const l = data as PublicListing;
  const tz = stateTimeZone(l.state);
  const facts = [
    l.bedrooms != null ? `${Number(l.bedrooms)} bed` : null,
    l.bathrooms != null ? `${Number(l.bathrooms)} bath` : null,
    l.square_feet ? `${l.square_feet.toLocaleString()} sq ft` : null,
  ].filter(Boolean);
  const place = [l.street, `${l.city}, ${l.state} ${l.postal_code}`].filter(Boolean).join(", ");

  return (
    <>
      {l.photos.length > 0 && (
        <div className="mb-6 grid gap-2 sm:grid-cols-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={listingPhotoUrl(l.photos[0])} alt={l.title} className="aspect-[4/3] w-full rounded-lg object-cover sm:col-span-2 sm:row-span-2 sm:h-full" />
          {l.photos.slice(1, 3).map((ph) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={ph} src={listingPhotoUrl(ph)} alt="" className="aspect-[4/3] w-full rounded-lg object-cover" />
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <header>
            <h1 className="font-display text-2xl font-extrabold text-brand-900 dark:text-white">{l.title}</h1>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{place}</p>
            <p className="mt-3 text-2xl font-semibold">{money(l.rent_cents)}<span className="text-base font-normal text-zinc-500">/month</span></p>
            <p className="mt-1 text-sm text-zinc-600">{[...facts, l.available_on ? `Available ${shortDate(l.available_on)}` : "Available now"].join(" · ")}</p>
          </header>
          {l.description && <Card><p className="whitespace-pre-wrap text-sm leading-6">{l.description}</p></Card>}
          <Card title="Details">
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              {l.deposit_cents != null && <div><dt className="text-zinc-500">Deposit</dt><dd>{money(l.deposit_cents)}</dd></div>}
              {l.lease_terms && <div><dt className="text-zinc-500">Lease</dt><dd>{l.lease_terms}</dd></div>}
              {l.pets_policy && <div><dt className="text-zinc-500">Pets</dt><dd>{l.pets_policy}</dd></div>}
              <div><dt className="text-zinc-500">Listed by</dt><dd>{l.owner_name}</dd></div>
            </dl>
            {l.amenities.length > 0 && (
              <ul className="mt-4 flex flex-wrap gap-2">{l.amenities.map((a) => <li key={a} className="rounded-full bg-brand-50 px-3 py-1 text-xs text-brand-800">{a}</li>)}</ul>
            )}
          </Card>
          {l.photos.length > 3 && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {l.photos.slice(3).map((ph) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={ph} src={listingPhotoUrl(ph)} alt="" loading="lazy" className="aspect-[4/3] w-full rounded-lg object-cover" />
              ))}
            </div>
          )}
        </div>

        <div className="space-y-6">
          {l.apply_token && (
            <Card>
              <p className="mb-3 text-sm">Ready to apply? There&apos;s no fee to apply.</p>
              <Link href={`/apply/${l.apply_token}`} className="inline-flex w-full items-center justify-center rounded-md bg-coral-500 px-3.5 py-2 text-sm font-semibold text-brand-900 hover:bg-coral-300">Apply now</Link>
            </Card>
          )}
          <Card title={l.slots.length ? "Book a showing or ask a question" : "Ask a question"}>
            <ActionForm action={submitInquiry} submitLabel={l.slots.length ? "Send" : "Send question"}>
              <input type="hidden" name="slug" value={slug} />
              <div aria-hidden className="hidden"><label>Company website<input name="company_website" tabIndex={-1} autoComplete="off" /></label></div>
              <Field label="Your name"><Input name="name" required maxLength={120} autoComplete="name" /></Field>
              <Field label="Email"><Input name="email" type="email" required maxLength={200} autoComplete="email" /></Field>
              <Field label="Phone (optional)"><Input name="phone" type="tel" maxLength={30} autoComplete="tel" /></Field>
              {l.slots.length > 0 && (
                <Field label="Showing time (optional)">
                  <Select name="slot_id" defaultValue="">
                    <option value="">No showing yet, just a question</option>
                    {l.slots.map((s) => <option key={s.id} value={s.id}>{showingTime(s.starts_at, tz)}</option>)}
                  </Select>
                </Field>
              )}
              <Field label="Desired move-in"><Input name="desired_move_in" type="date" /></Field>
              {l.questions.map((q, i) => (
                <Field key={i} label={q}><Input name={`answer_${i}`} required maxLength={1000} /></Field>
              ))}
              <Field label="Message (optional)"><Textarea name="message" rows={3} maxLength={2000} /></Field>
              <Captcha />
            </ActionForm>
          </Card>
          <p className="text-xs text-zinc-500">{FAIR_HOUSING_NOTE}</p>
        </div>
      </div>
    </>
  );
}
