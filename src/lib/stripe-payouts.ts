import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { todayIso } from "@/lib/format";
import { payoutTransactions } from "@/lib/integrations/stripe-connect";
import { postEntry, reverseEntry } from "@/lib/ledger/post";
import { payoutEntry } from "@/lib/ledger/posting";
import { notifyOwners } from "@/lib/notify";
import { rentInPayout } from "@/lib/payouts";

/*
 * Stripe pays an owner's rent into their bank in batches. Rent is posted to
 * "payments in transit" when it clears; these move it to the bank account in
 * the books when the payout lands, with Stripe's fees as an expense.
 */

export interface StripePayout {
  id: string;
  amount: number;
  automatic: boolean;
  /** Seconds since 1970. */
  arrival_date: number;
}

async function ownerOf(db: SupabaseClient, accountId: string) {
  const { data, error } = await db.from("entities")
    .select("id, workspace_id, books_closed_through, workspaces(time_zone)").eq("stripe_account_id", accountId).maybeSingle();
  if (error) throw new Error(error.message);
  return data as unknown as { id: string; workspace_id: string; books_closed_through: string | null; workspaces: { time_zone: string } } | null;
}

export async function postPayout(db: SupabaseClient, payout: StripePayout, accountId: string): Promise<void> {
  const owner = await ownerOf(db, accountId);
  if (!owner) return;
  // Stripe can only itemize the payouts it schedules itself. For one the owner started by hand, all of it is money from transit.
  let rent = payout.amount;
  if (payout.automatic) {
    const lines = (await payoutTransactions(payout.id, accountId)).filter((t) => t.type !== "payout").map((t) => ({
      type: t.type, amount: t.amount, paymentIntent: (typeof t.source === "object" && t.source?.payment_intent) || null,
    }));
    const intents = [...new Set(lines.map((l) => l.paymentIntent).filter((i): i is string => Boolean(i)))];
    const rentByIntent = new Map<string, number>();
    for (let i = 0; i < intents.length; i += 100) {
      const { data, error } = await db.from("payments").select("provider_ref, amount_cents")
        .eq("provider", "stripe").eq("workspace_id", owner.workspace_id).in("provider_ref", intents.slice(i, i + 100));
      if (error) throw new Error(error.message);
      for (const p of data) rentByIntent.set(p.provider_ref, Number(p.amount_cents));
    }
    rent = rentInPayout(lines, rentByIntent);
  }
  if (payout.amount === 0 && rent === 0) return;

  const today = todayIso(owner.workspaces.time_zone);
  const arrived = new Date(payout.arrival_date * 1000).toISOString().slice(0, 10);
  const closed = owner.books_closed_through && owner.books_closed_through >= arrived;
  await postEntry(db, payoutEntry({
    entityId: owner.id, date: closed || arrived > today ? today : arrived, payoutId: payout.id, payoutCents: payout.amount, rentCents: rent,
  }));
}

/** The bank rejected a payout: the money is back in the owner's Stripe balance. */
export async function undoPayout(db: SupabaseClient, payout: StripePayout, accountId: string): Promise<void> {
  const owner = await ownerOf(db, accountId);
  if (!owner) return;
  const { data: entry, error } = await db.from("journal_entries").select("id, entry_date")
    .eq("entity_id", owner.id).eq("idempotency_key", `payout:${payout.id}`).maybeSingle();
  if (error) throw new Error(error.message);
  if (entry) {
    const { data: undone } = await db.from("journal_entries").select("id").eq("reverses_entry_id", entry.id).maybeSingle();
    const today = todayIso(owner.workspaces.time_zone);
    if (!undone) await reverseEntry(db, entry.id, entry.entry_date > today ? entry.entry_date : today, "Stripe payout returned by the bank");
  }
  await notifyOwners(db, {
    workspace_id: owner.workspace_id, kind: "payout_failed", title: "Your bank rejected a rent payout",
    body: "The money is safe in your Stripe balance. Check the bank account in your Stripe dashboard so the next payout goes through.",
    link: "/app/entities", dedupe_key: `payout-failed:${payout.id}`,
  });
}
