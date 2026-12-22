import Link from "next/link";
import { io } from "next/cache";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { PlaidConnectButton } from "@/components/plaid-connect";
import { SmallActionButton } from "@/components/small-action";
import { Badge, Card, EmptyState, Field, Input, PageHeader, Select, Stat, Table, Td } from "@/components/ui";
import {
  categorizeBankTransaction, createBankFeed, importBankStatement, matchAllSuggested, matchBankTransaction,
  saveReconciliation, setBankTransactionExcluded, syncBankFeed, unmatchBankTransaction,
} from "@/lib/actions/bank";
import { matchCandidates } from "@/lib/bank/import";
import { ledgerCandidates, shift } from "@/lib/bank/feeds-db";
import { money, shortDate, todayIso } from "@/lib/format";
import { plaidEnabled } from "@/lib/integrations/plaid";
import { accountingContext, withEntity } from "../context";
import { AccountingNav, NoEntity } from "../header";

export default function BankPage({ searchParams }: PageProps<"/app/accounting/bank">) {
  return (
    <>
      <PageHeader title="Bank feeds" description="Bring in your bank's transactions, match them to your books, and reconcile each statement." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <Bank searchParams={searchParams} />
      </Suspense>
    </>
  );
}

type Feed = { id: string; name: string; mask: string | null; provider: string; gl_account_id: string; last_synced_at: string | null; institution_name: string | null };

async function Bank({ searchParams }: { searchParams: PageProps<"/app/accounting/bank">["searchParams"] }) {
  const sp = await searchParams;
  const ctx = await accountingContext(sp.entity);
  if (!ctx.entity) return <NoEntity />;
  await io();
  const { supabase, entity } = ctx;
  const { data: feedRows } = await supabase.from("bank_feeds")
    .select("id, name, mask, provider, gl_account_id, last_synced_at, institution_name")
    .eq("entity_id", entity.id).is("archived_at", null).order("name");
  const feeds = (feedRows ?? []) as Feed[];
  const { data: counts } = feeds.length
    ? await supabase.from("bank_transactions").select("feed_id").eq("entity_id", entity.id).eq("status", "unmatched").limit(10000)
    : { data: [] as { feed_id: string }[] };
  const unmatched = new Map<string, number>();
  for (const c of counts ?? []) unmatched.set(c.feed_id, (unmatched.get(c.feed_id) ?? 0) + 1);
  const selected = feeds.find((f) => f.id === sp.feed) ?? feeds[0];
  const linked = new Set(feeds.map((f) => f.gl_account_id));
  const freeBanks = ctx.banks.filter((b) => !linked.has(b.gl_account_id));
  const balance = new Map(ctx.accounts.map((a) => [a.gl_account_id, a.balance_cents]));

  return (
    <>
      <AccountingNav entities={ctx.entities} entityId={entity.id} current="/app/accounting/bank" />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {feeds.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2">
              {feeds.map((f) => (
                <Link key={f.id} href={withEntity("/app/accounting/bank", entity.id, { feed: f.id })}
                  className={`block rounded-lg border bg-white p-4 transition hover:border-brand-600 dark:bg-zinc-950 ${f.id === selected?.id ? "border-brand-700 ring-1 ring-brand-700" : "border-line dark:border-zinc-800"}`}>
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{f.name}{f.mask ? ` ••${f.mask}` : ""}</span>
                    {f.provider === "plaid" ? <Badge tone="green">Connected</Badge> : <Badge>File import</Badge>}
                  </div>
                  <div className="mt-2 text-sm text-zinc-500">Book balance <span className="font-medium text-zinc-900 tabular-nums dark:text-zinc-100">{money(balance.get(f.gl_account_id) ?? 0)}</span></div>
                  <div className="mt-1 text-sm">{unmatched.get(f.id) ? <span className="text-amber-700">{unmatched.get(f.id)} to review</span> : <span className="text-zinc-500">All caught up</span>}</div>
                </Link>
              ))}
            </div>
          )}
          {selected ? <FeedDetail feed={selected} ctx={ctx} view={typeof sp.view === "string" ? sp.view : "unmatched"} /> : (
            <Card><EmptyState>Add a bank account on the right to start importing transactions.</EmptyState></Card>
          )}
        </div>
        <div className="space-y-6">
          <Card title="Connect your bank">
            {plaidEnabled() ? (
              <>
                <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">Sign in to your bank through Plaid. New transactions come in automatically; we never see your bank password.</p>
                <PlaidConnectButton entityId={entity.id} />
              </>
            ) : (
              <p className="text-sm text-zinc-600 dark:text-zinc-400">Automatic bank connections are coming soon. For now, download a CSV, OFX or QFX file from your bank&apos;s website and import it. It takes about a minute.</p>
            )}
          </Card>
          <Card title="Add a bank account for import">
            <ActionForm action={createBankFeed} submitLabel="Add">
              <input type="hidden" name="entity_id" value={entity.id} />
              <Field label="Account in your books">
                <Select name="gl_account_id" defaultValue={freeBanks[0]?.gl_account_id ?? "new"}>
                  {freeBanks.map((b) => <option key={b.gl_account_id} value={b.gl_account_id}>{b.code} · {b.name}</option>)}
                  <option value="new">+ New bank account</option>
                </Select>
              </Field>
              <Field label="Name" hint="Needed for a new account, e.g. Chase Checking"><Input name="name" maxLength={80} /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Bank (optional)"><Input name="institution_name" maxLength={80} /></Field>
                <Field label="Last 4 (optional)"><Input name="mask" maxLength={4} inputMode="numeric" /></Field>
              </div>
            </ActionForm>
          </Card>
        </div>
      </div>
    </>
  );
}

type Ctx = NonNullable<Awaited<ReturnType<typeof accountingContext>>> & { entity: { id: string; name: string } };

async function FeedDetail({ feed, ctx, view }: { feed: Feed; ctx: Ctx; view: string }) {
  const { supabase, entity } = ctx;
  const status = ["unmatched", "matched", "excluded"].includes(view) ? view : "unmatched";
  const { data: txns } = await supabase.from("bank_transactions")
    .select("id, posted_on, amount_cents, description, status, journal_entry_id")
    .eq("feed_id", feed.id).eq("status", status).order("posted_on", { ascending: status === "unmatched" }).limit(300);
  const rows = txns ?? [];
  const candidates = status === "unmatched" && rows.length
    ? await ledgerCandidates(supabase, feed.gl_account_id, shift(rows[0].posted_on, -7), shift(rows[rows.length - 1].posted_on, 7))
    : [];
  const { data: recs } = await supabase.from("bank_reconciliations")
    .select("id, statement_date, statement_balance_cents, book_balance_cents").eq("gl_account_id", feed.gl_account_id)
    .order("statement_date", { ascending: false }).limit(6);
  const categories = ctx.accounts.filter((a) => !a.archived && !a.is_bank_account && a.gl_account_id !== feed.gl_account_id);
  const groups: [string, typeof categories][] = [
    ["Expenses", categories.filter((a) => a.account_type === "expense")],
    ["Income", categories.filter((a) => a.account_type === "income")],
    ["Owner", categories.filter((a) => a.account_type === "equity")],
    ["Liabilities", categories.filter((a) => a.account_type === "liability")],
    ["Other assets", categories.filter((a) => a.account_type === "asset")],
  ];
  const tab = (v: string, label: string) => (
    <Link href={withEntity("/app/accounting/bank", entity.id, { feed: feed.id, view: v })}
      className={`rounded-full px-3 py-1 text-sm ${status === v ? "bg-brand-700 text-white" : "text-zinc-600 hover:bg-brand-50 dark:text-zinc-400"}`}>{label}</Link>
  );

  return (
    <>
      <Card title={`${feed.name}${feed.mask ? ` ••${feed.mask}` : ""}`}>
        <div className="mb-4 flex flex-wrap items-end gap-4">
          {feed.provider === "plaid" ? (
            <ActionForm action={syncBankFeed} submitLabel="Get new transactions" className="flex items-center gap-3">
              <input type="hidden" name="feed_id" value={feed.id} />
            </ActionForm>
          ) : (
            <ActionForm action={importBankStatement} submitLabel="Import" className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="feed_id" value={feed.id} />
              <Field label="Statement file (CSV, OFX, QFX)">
                <input type="file" name="file" required accept=".csv,.ofx,.qfx,.qbo,text/csv"
                  className="block text-sm file:mr-3 file:rounded-md file:border file:border-zinc-300 file:bg-white file:px-3 file:py-1.5 file:text-sm" />
              </Field>
            </ActionForm>
          )}
          <span className="text-xs text-zinc-500">{feed.last_synced_at ? `Last updated ${shortDate(feed.last_synced_at, ctx.workspace.time_zone)}` : "No transactions yet"}</span>
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {tab("unmatched", "To review")}{tab("matched", "Matched")}{tab("excluded", "Excluded")}
          {status === "unmatched" && rows.length > 0 && (
            <span className="ml-auto"><SmallActionButton action={matchAllSuggested} id={feed.id} label="Match all exact matches" extra={{ feed_id: feed.id }} /></span>
          )}
        </div>
        <Table head={["Date", "Description", "Amount", ""]} empty={!rows.length && <EmptyState>{status === "unmatched" ? "Nothing to review." : "None yet."}</EmptyState>}>
          {rows.map((t) => {
            const amount = Number(t.amount_cents);
            const hit = status === "unmatched" ? matchCandidates({ postedOn: t.posted_on, amountCents: amount }, candidates, 5)[0] : undefined;
            return (
              <tr key={t.id} className="align-top">
                <Td className="whitespace-nowrap">{shortDate(t.posted_on)}</Td>
                <Td>
                  <div>{t.description}</div>
                  {hit && (
                    <div className="mt-1 text-xs text-brand-800 dark:text-brand-300">
                      Looks like: {hit.description || "entry"} on {shortDate(hit.entryDate)}{" "}
                      <SmallActionButton action={matchBankTransaction} id={t.id} label="Match" extra={{ journal_entry_id: hit.journalEntryId }} />
                    </div>
                  )}
                  {status === "unmatched" && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs font-medium text-brand-700">{hit ? "Or record as new" : "Record it"}</summary>
                      <ActionForm action={categorizeBankTransaction} submitLabel="Save" className="mt-2 grid gap-2 sm:grid-cols-2">
                        <input type="hidden" name="id" value={t.id} />
                        <Select name="account_id" required defaultValue="" aria-label="Category">
                          <option value="" disabled>Category…</option>
                          {groups.filter(([, list]) => list.length).map(([label, list]) => (
                            <optgroup key={label} label={label}>
                              {list.map((a) => <option key={a.gl_account_id} value={a.gl_account_id}>{a.code} · {a.name}</option>)}
                            </optgroup>
                          ))}
                        </Select>
                        <Select name="property_id" defaultValue="" aria-label="Property">
                          <option value="">No property</option>
                          {ctx.properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </Select>
                        <Select name="vendor_id" defaultValue="" aria-label="Vendor">
                          <option value="">No vendor</option>
                          {ctx.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                        </Select>
                        <Input name="memo" maxLength={200} defaultValue={t.description.slice(0, 200)} aria-label="Memo" />
                      </ActionForm>
                    </details>
                  )}
                </Td>
                <Td className={`whitespace-nowrap tabular-nums ${amount > 0 ? "text-brand-800 dark:text-brand-300" : ""}`}>{amount > 0 ? "+" : "−"}{money(Math.abs(amount))}</Td>
                <Td className="whitespace-nowrap text-right">
                  {status === "unmatched" && <SmallActionButton action={setBankTransactionExcluded} id={t.id} label="Exclude" extra={{ exclude: "1" }} />}
                  {status === "excluded" && <SmallActionButton action={setBankTransactionExcluded} id={t.id} label="Restore" />}
                  {status === "matched" && <SmallActionButton action={unmatchBankTransaction} id={t.id} label="Undo" />}
                </Td>
              </tr>
            );
          })}
        </Table>
      </Card>
      <Card title="Reconcile a statement">
        <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">Enter the ending balance from your bank statement. We compare it with your books on the same date.</p>
        <ActionForm action={saveReconciliation} submitLabel="Reconcile" className="grid gap-3 sm:grid-cols-3 sm:items-end">
          <input type="hidden" name="feed_id" value={feed.id} />
          <Field label="Statement end date"><Input name="statement_date" type="date" required defaultValue={todayIso(ctx.workspace.time_zone)} /></Field>
          <Field label="Ending balance"><Input name="statement_balance" required inputMode="decimal" placeholder="4,250.00" /></Field>
          <Field label="Notes (optional)"><Input name="notes" maxLength={500} /></Field>
        </ActionForm>
        {recs && recs.length > 0 && (
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            {recs.map((r) => {
              const diff = Number(r.statement_balance_cents) - Number(r.book_balance_cents);
              return (
                <Stat key={r.id} label={`Statement ${shortDate(r.statement_date)}`} value={money(Number(r.statement_balance_cents))}
                  hint={diff === 0 ? "✓ Matches the books" : `Books ${money(Number(r.book_balance_cents))} (off by ${money(Math.abs(diff))})`} />
              );
            })}
          </div>
        )}
      </Card>
    </>
  );
}
