"use server";

import { headers } from "next/headers";
import { clientIp, verifyCaptcha } from "@/lib/captcha";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { type ActionState, FormError, dollars, handle, integer, isoDate, requiredText, text, uuid } from "@/lib/forms";
import { MAX_PHOTOS, localToUtc, showingTime, splitList, stateTimeZone } from "@/lib/listings";
import { appUrl, sendEmail } from "@/lib/integrations/email";
import { money } from "@/lib/format";
import { PRODUCT_NAME } from "@/lib/config";
import { SkipUnavailable, draftText } from "@/lib/skip/run";

function listingFields(form: FormData) {
  return {
    title: requiredText(form, "title", 120),
    description: text(form, "description", { max: 6000 }),
    rent_cents: dollars(form, "rent", { required: true })!,
    deposit_cents: dollars(form, "deposit", { allowZero: true }),
    available_on: isoDate(form, "available_on"),
    lease_terms: text(form, "lease_terms", { max: 200 }),
    pets_policy: text(form, "pets_policy", { max: 200 }),
    amenities: splitList(text(form, "amenities", { max: 3000 }), { max: 40, maxLength: 60, commas: true }),
    prescreen_questions: splitList(text(form, "questions", { max: 3000 }), { max: 10, maxLength: 200 }),
    show_street_address: form.get("show_street_address") === "on",
    syndicate: form.get("syndicate") === "on",
  };
}

/** Stored when a unit has no rent yet; a listing can't be published with it. */
const PLACEHOLDER_RENT_CENTS = 100;

export async function createListing(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const unitId = uuid(form, "unit_id", { required: true })!;
    const { data: unit } = await supabase.from("units")
      .select("id, label, property_id, market_rent_cents, bedrooms, bathrooms, properties(name, city)")
      .eq("id", unitId).is("archived_at", null).maybeSingle();
    if (!unit) throw new FormError("Choose a unit");
    const p = unit.properties as unknown as { name: string; city: string };
    const beds = unit.bedrooms != null ? `${Number(unit.bedrooms)}BR ` : "";
    const { data, error } = await supabase.from("listings").insert({
      workspace_id: workspace.id, property_id: unit.property_id, unit_id: unit.id,
      title: text(form, "title", { max: 120 }) ?? `${beds}${p.name}${unit.label !== "Main" ? ` · ${unit.label}` : ""}, ${p.city}`.slice(0, 120),
      rent_cents: dollars(form, "rent") ?? unit.market_rent_cents ?? PLACEHOLDER_RENT_CENTS,
      prescreen_questions: ["When would you like to move in?", "How many people will live in the home?", "Do you have pets? Please describe them."],
    }).select("id").single();
    if (error) throw error;
    redirect(`/app/listings/${data.id}`);
  });
}

export async function saveListing(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { error } = await supabase.from("listings").update(listingFields(form)).eq("id", id);
    if (error) throw error;
    revalidatePath(`/app/listings/${id}`);
    return { ok: "Listing saved." };
  });
}

/** Publishing opens (or reuses) an application link for the unit so renters can apply from the listing. */
export async function setListingStatus(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const status = text(form, "status", { required: true, max: 10 })!;
    if (!["draft", "published", "closed"].includes(status)) throw new FormError("Unknown status");
    const { data: l } = await supabase.from("listings")
      .select("id, property_id, unit_id, title, rent_cents, description, application_link_id").eq("id", id).maybeSingle();
    if (!l) throw new FormError("Listing not found");
    if (status === "published" && !(l.description ?? "").trim()) throw new FormError("Add a description before publishing.");
    if (status === "published" && Number(l.rent_cents) <= PLACEHOLDER_RENT_CENTS) throw new FormError("Set the monthly rent before publishing.");
    const update: Record<string, unknown> = { status };
    if (status === "published") {
      const { data: link } = l.application_link_id
        ? await supabase.from("application_links").select("id, is_open").eq("id", l.application_link_id).maybeSingle()
        : { data: null };
      if (link && !link.is_open) {
        await supabase.from("application_links").update({ is_open: true, closed_at: null }).eq("id", link.id);
      } else if (!link) {
        const { data: created, error } = await supabase.from("application_links").insert({
          workspace_id: workspace.id, property_id: l.property_id, unit_id: l.unit_id, title: l.title, rent_cents: l.rent_cents,
        }).select("id").single();
        if (error) throw error;
        update.application_link_id = created.id;
      }
    }
    if (status === "closed" && l.application_link_id && form.get("close_applications") === "on") {
      await supabase.from("application_links").update({ is_open: false, closed_at: new Date().toISOString() }).eq("id", l.application_link_id);
    }
    const { error } = await supabase.from("listings").update(update).eq("id", id);
    if (error) throw error;
    revalidatePath(`/app/listings/${id}`);
    revalidatePath("/app/listings");
    return { ok: status === "published" ? "Published. Share the link anywhere you advertise." : status === "closed" ? "Listing closed." : "Moved back to draft." };
  });
}

export async function deleteListing(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { data: photos } = await supabase.from("listing_photos").select("storage_path").eq("listing_id", id);
    const { error } = await supabase.from("listings").delete().eq("id", id).eq("workspace_id", workspace.id);
    if (error) throw error;
    if (photos?.length) await supabase.storage.from("listing-photos").remove(photos.map((p) => p.storage_path));
    redirect("/app/listings");
  });
}

/** Called by the photo uploader after files are in storage. */
export async function addListingPhotos(listingId: string, paths: string[]): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const { count } = await supabase.from("listing_photos").select("id", { count: "exact", head: true }).eq("listing_id", listingId);
    if ((count ?? 0) + paths.length > MAX_PHOTOS) throw new FormError(`A listing can have up to ${MAX_PHOTOS} photos.`);
    const prefix = `${workspace.id}/${listingId}/`;
    const rows = paths.filter((p) => p.startsWith(prefix) && !p.includes("..")).map((p, i) => ({
      workspace_id: workspace.id, listing_id: listingId, storage_path: p, sort_order: (count ?? 0) + i,
    }));
    if (!rows.length) throw new FormError("Nothing to add.");
    const { error } = await supabase.from("listing_photos").insert(rows);
    if (error) throw error;
    revalidatePath(`/app/listings/${listingId}`);
    return { ok: `${rows.length} photo${rows.length === 1 ? "" : "s"} added.` };
  });
}

export async function removeListingPhoto(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { data } = await supabase.from("listing_photos").delete().eq("id", id).select("storage_path, listing_id").maybeSingle();
    if (data) {
      await supabase.storage.from("listing-photos").remove([data.storage_path]);
      revalidatePath(`/app/listings/${data.listing_id}`);
    }
    return { ok: "Photo removed." };
  });
}

export async function makeCoverPhoto(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { data } = await supabase.from("listing_photos").select("listing_id").eq("id", id).maybeSingle();
    if (!data) throw new FormError("Photo not found");
    const { data: all } = await supabase.from("listing_photos").select("id").eq("listing_id", data.listing_id).order("sort_order").order("created_at");
    const ordered = [id, ...(all ?? []).map((p) => p.id).filter((p) => p !== id)];
    for (const [i, pid] of ordered.entries()) await supabase.from("listing_photos").update({ sort_order: i }).eq("id", pid);
    revalidatePath(`/app/listings/${data.listing_id}`);
    return { ok: "Cover photo set." };
  });
}

/** Skip writes a listing description from the unit's facts and the owner's notes. */
export async function draftListingDescription(_prev: ActionState, form: FormData): Promise<ActionState & { draft?: string }> {
  try {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const notes = text(form, "notes", { max: 1500 });
    const { data: l } = await supabase.from("listings")
      .select("title, rent_cents, deposit_cents, available_on, lease_terms, pets_policy, amenities, units(label, bedrooms, bathrooms, square_feet), properties(name, city, state, property_type, year_built)")
      .eq("id", id).maybeSingle();
    if (!l) return { error: "Listing not found" };
    const limit = Math.max(0, Number(process.env.SKIP_DAILY_LIMIT ?? 40) || 0);
    const { data: quota } = await supabase.rpc("use_skip_question", { daily_limit: limit });
    if (Array.isArray(quota) && quota[0] && !quota[0].allowed) return { error: "You've reached today's Skip limit. Try again tomorrow." };
    const facts = JSON.stringify({ ...l, rent: money(l.rent_cents), deposit: l.deposit_cents != null ? money(l.deposit_cents) : null, owner_notes: notes });
    const draft = await draftText(
      "You write rental listing descriptions for independent landlords. Write 120-200 words of warm, specific, plain-English copy " +
      "from the facts given. No headings, no emoji, no ALL CAPS, no invented features. Follow the Fair Housing Act: describe the " +
      "property, never the kind of person who should live there (no mention of families, children, age, religion, race, national " +
      "origin, sex, disability or 'ideal for' anyone). End with one sentence inviting renters to book a showing or apply online.",
      `Facts about the rental (JSON):\n${facts}`,
    );
    return { ok: "Draft ready. Edit it, then save.", draft };
  } catch (e) {
    if (e instanceof SkipUnavailable) return { error: "Skip is still getting set up here. Write the description yourself for now." };
    if (e instanceof FormError) return { error: e.message };
    return { error: "Skip couldn't write a draft right now. Try again in a minute." };
  }
}

// ---------------------------------------------------------------------------
// Showings
// ---------------------------------------------------------------------------
export async function addShowingSlots(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const id = uuid(form, "listing_id", { required: true })!;
    const { data: l } = await supabase.from("listings").select("id, properties(state)").eq("id", id).maybeSingle();
    if (!l) throw new FormError("Listing not found");
    const tz = stateTimeZone((l.properties as unknown as { state: string }).state);
    const start = text(form, "starts_at", { required: true, max: 16 })!;
    const minutes = integer(form, "duration", 10, 240, 30);
    const count = integer(form, "count", 1, 16, 1);
    const capacity = integer(form, "capacity", 1, 20, 1);
    let first: string;
    try { first = localToUtc(start, tz); } catch { throw new FormError("Pick a date and time"); }
    if (Date.parse(first) < Date.now()) throw new FormError("Pick a time in the future");
    const rows = Array.from({ length: count }, (_, i) => ({
      workspace_id: workspace.id, listing_id: id, duration_minutes: minutes, capacity,
      starts_at: new Date(Date.parse(first) + i * minutes * 60000).toISOString(),
    }));
    const { error } = await supabase.from("showing_slots").insert(rows);
    if (error) throw error;
    revalidatePath(`/app/listings/${id}`);
    return { ok: `${count} showing time${count === 1 ? "" : "s"} added.` };
  });
}

export async function cancelShowingSlot(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { data: slot, error } = await supabase.from("showing_slots").update({ canceled_at: new Date().toISOString() })
      .eq("id", id).select("id, listing_id, starts_at, listings(title, properties(state))").maybeSingle();
    if (error) throw error;
    if (!slot) throw new FormError("Showing not found");
    const { data: leads } = await supabase.from("listing_leads").update({ showing_status: "canceled" })
      .eq("showing_slot_id", id).eq("showing_status", "booked").select("name, email");
    const l = slot.listings as unknown as { title: string; properties: { state: string } };
    const when = showingTime(slot.starts_at, stateTimeZone(l.properties.state));
    let emailed = 0;
    for (const lead of leads ?? []) {
      const ok = await sendEmail(lead.email, `Showing canceled: ${l.title}`,
        `Hi ${lead.name},\n\n${workspace.name} had to cancel the showing on ${when}. Sorry for the change. Reply to this email or visit the listing to pick another time.\n\n${PRODUCT_NAME}`).catch(() => false);
      if (ok) emailed++;
    }
    revalidatePath(`/app/listings/${slot.listing_id}`);
    return { ok: leads?.length ? `Canceled. ${emailed} of ${leads.length} renter${leads.length === 1 ? "" : "s"} emailed.` : "Canceled." };
  });
}

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------
export async function updateLead(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const status = text(form, "status", { max: 20 });
    const showing = text(form, "showing_status", { max: 20 });
    const update: Record<string, unknown> = {};
    if (status) update.status = status;
    if (showing) update.showing_status = showing;
    if (form.has("owner_notes")) update.owner_notes = text(form, "owner_notes", { max: 2000 });
    const { data, error } = await supabase.from("listing_leads").update(update).eq("id", id).select("listing_id").maybeSingle();
    if (error) throw error;
    if (data) revalidatePath(`/app/listings/${data.listing_id}`);
    return { ok: "Saved." };
  });
}

/** Emails the renter the application link for this listing. */
export async function inviteLeadToApply(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    const { supabase, workspace } = await requireWorkspace();
    const id = uuid(form, "id", { required: true })!;
    const { data: lead } = await supabase.from("listing_leads")
      .select("id, name, email, listing_id, listings(title, status, application_links(token, is_open))").eq("id", id).maybeSingle();
    if (!lead) throw new FormError("Lead not found");
    const l = lead.listings as unknown as { title: string; application_links: { token: string; is_open: boolean } | null };
    if (!l.application_links?.is_open) throw new FormError("Publish the listing first so it has an open application link.");
    const url = `${appUrl()}/apply/${l.application_links.token}`;
    const sent = await sendEmail(lead.email, `Apply for ${l.title}`,
      `Hi ${lead.name},\n\nThanks for your interest in ${l.title}. ${workspace.name} invites you to apply. There's no fee to apply:\n${url}\n\n${PRODUCT_NAME}`).catch(() => false);
    await supabase.from("listing_leads").update({ status: "contacted" }).eq("id", id).eq("status", "new");
    revalidatePath(`/app/listings/${lead.listing_id}`);
    return { ok: sent ? `Application link emailed to ${lead.email}.` : `Email isn't set up yet. Send ${lead.name} this link: ${url}` };
  });
}

// ---------------------------------------------------------------------------
// Public: renter inquiry
// ---------------------------------------------------------------------------
export async function submitInquiry(_prev: ActionState, form: FormData): Promise<ActionState> {
  return handle(async () => {
    if (text(form, "company_website")) return { ok: "Thanks!" }; // honeypot
    await verifyCaptcha(form, clientIp(await headers()));
    const slug = text(form, "slug", { required: true, max: 12 })!;
    const supabase = await createClient();
    const { data: info } = await supabase.rpc("listing_public", { p_slug: slug });
    if (!info) throw new FormError("This listing is no longer available.");
    const listing = info as { title: string; questions: string[]; state: string; owner_name: string };
    const answers = listing.questions.map((q, i) => ({ q, a: (text(form, `answer_${i}`, { required: true, max: 1000 }) ?? "") }));
    const email = requiredText(form, "email", 200);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new FormError("Enter a valid email");
    const lead = {
      name: requiredText(form, "name", 120), email, phone: text(form, "phone", { max: 30 }),
      message: text(form, "message", { max: 2000 }), desired_move_in: isoDate(form, "desired_move_in"),
      answers, slot_id: uuid(form, "slot_id"),
    };
    const { data, error } = await supabase.rpc("submit_listing_inquiry", { p_slug: slug, p_lead: lead });
    if (error) {
      if (/just taken|no longer available|Too many/.test(error.message)) throw new FormError(error.message);
      throw error;
    }
    const row = (data as { lead_id: string; showing_starts_at: string | null }[])[0];
    const when = row.showing_starts_at ? showingTime(row.showing_starts_at, stateTimeZone(listing.state)) : null;
    await sendEmail(lead.email, when ? `Showing booked: ${listing.title}` : `We got your question about ${listing.title}`,
      `Hi ${lead.name},\n\n${when ? `You're booked for a showing on ${when}.` : "Your message was sent to the owner."} ${listing.owner_name} will follow up by email${lead.phone ? " or phone" : ""}.\n\nListing: ${appUrl()}/rent/${slug}\n\n${PRODUCT_NAME}`).catch(() => false);
    return { ok: when ? `You're booked for ${when}. A confirmation is on its way to ${lead.email}.` : `Sent! ${listing.owner_name} will get back to you by email.` };
  });
}
