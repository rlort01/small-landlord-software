import { checkPayoutSetup, openStripeDashboard, setAchFeePayer, startPayoutSetup } from "@/lib/actions/payouts";
import { providerStatus } from "@/lib/payments";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, EmptyState, Field, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { createEntity, removeEntity, restoreEntity } from "@/lib/actions/portfolio";
import { RemoveButton, RestoreButton } from "@/components/archive-controls";

const TYPE_LABELS: Record<string, string> = {
  individual: "Individual", llc: "LLC", partnership: "Partnership", corporation: "Corporation", trust: "Trust",
};

export default function EntitiesPage() {
  return (
    <>
      <PageHeader title="Owners & LLCs" description="Each owner keeps separate books, bank accounts and tax reports." />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Your entities" className="lg:col-span-2">
          <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><EntityList /></Suspense>
        </Card>
        <Card title="Add an entity">
          <ActionForm action={createEntity} submitLabel="Add entity">
            <Field label="Legal name"><Input name="name" required maxLength={100} placeholder="Oak Street Holdings LLC" /></Field>
            <Field label="Type">
              <Select name="entity_type" defaultValue="llc">
                {Object.entries(TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </Field>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}

async function EntityList() {
  const { supabase } = await requireWorkspace();
  const { data, error } = await supabase
    .from("entities")
    .select("id, name, entity_type, archived_at, stripe_account_id, stripe_payouts_ready, ach_fee_to_tenant, properties(count)")
    .is("properties.archived_at", null)
    .order("name");
  if (error) throw new Error(error.message);
  const payoutsOn = providerStatus().connect;
  const active = (data ?? []).filter((e) => !e.archived_at);
  const archived = (data ?? []).filter((e) => e.archived_at);
  return (
    <>
      <Table head={payoutsOn ? ["Name", "Type", "Properties", "Rent payouts", ""] : ["Name", "Type", "Properties", ""]} empty={!active.length && <EmptyState>No entities yet.</EmptyState>}>
        {active.map((e) => (
          <tr key={e.id}>
            <Td>{e.name}</Td>
            <Td>{TYPE_LABELS[e.entity_type] ?? e.entity_type}</Td>
            <Td>{(e.properties as unknown as { count: number }[])[0]?.count ?? 0}</Td>
            {payoutsOn && (
              <Td>
                {e.stripe_payouts_ready ? (
                  <div className="space-y-2">
                    <Badge tone="green">Payouts on</Badge>
                    <ActionForm action={setAchFeePayer} submitLabel="Save" className="flex items-end gap-2">
                      <input type="hidden" name="entity_id" value={e.id} />
                      <Field label="Bank fee (0.8%, max $5) paid by">
                        <Select name="payer" defaultValue={e.ach_fee_to_tenant ? "tenant" : "owner"}>
                          <option value="owner">This owner</option>
                          <option value="tenant">The tenant (added at checkout)</option>
                        </Select>
                      </Field>
                    </ActionForm>
                    <ActionForm action={openStripeDashboard} submitLabel="Open Stripe dashboard" className="space-y-1">
                      <input type="hidden" name="entity_id" value={e.id} />
                    </ActionForm>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <ActionForm action={startPayoutSetup} submitLabel={e.stripe_account_id ? "Continue setup" : "Set up payouts"} className="space-y-1">
                      <input type="hidden" name="entity_id" value={e.id} />
                    </ActionForm>
                    {e.stripe_account_id && (
                      <ActionForm action={checkPayoutSetup} submitLabel="I finished, check" className="space-y-1">
                        <input type="hidden" name="entity_id" value={e.id} />
                      </ActionForm>
                    )}
                  </div>
                )}
              </Td>
            )}
            <Td className="text-right"><RemoveButton action={removeEntity} id={e.id} label={e.name} /></Td>
          </tr>
        ))}
      </Table>
      {payoutsOn && (
        <p className="mt-3 text-xs text-zinc-500">
          Rent payouts: our payment partner Stripe verifies each owner and the bank account rent is paid into. Tenants&apos;
          bank and card payments are charged on that owner&apos;s own Stripe account and paid out to your bank; we never
          hold the money. Each owner pays Stripe&apos;s processing fees and is responsible for refunds, bank returns and
          disputes, which come out of their Stripe balance. Respond to disputes in the Stripe dashboard; you&apos;ll see them
          under <a href="/app/disputes" className="underline">Disputes</a>.
        </p>
      )}
      <p className="mt-3 text-xs text-zinc-500">
        Removing an entity deletes it, with its properties and units, if it has no leases or transactions. Otherwise it is
        archived along with its properties: hidden and not counted toward your plan, with its books kept for taxes.
        End active leases first.
      </p>
      {archived.length > 0 && (
        <div className="mt-6">
          <h3 className="mb-2 text-sm font-medium text-zinc-700">Archived</h3>
          <Table head={["Name", "Type", ""]}>
            {archived.map((e) => (
              <tr key={e.id}>
                <Td className="text-zinc-500">{e.name}</Td>
                <Td className="text-zinc-500">{TYPE_LABELS[e.entity_type] ?? e.entity_type}</Td>
                <Td className="text-right"><RestoreButton action={restoreEntity} id={e.id} /></Td>
              </tr>
            ))}
          </Table>
        </div>
      )}
    </>
  );
}
