import Link from "next/link";
import { Suspense } from "react";
import { RemoveButton } from "@/components/archive-controls";
import { OwnerDocsAckCard, OwnerDocsReminder } from "@/components/owner-docs-ack";
import { TemplateEditor } from "@/components/template-editor";
import { Badge, Card, EmptyState, PageHeader, Table, Td } from "@/components/ui";
import { US_STATES } from "@/lib/address/states";
import { archiveTemplate } from "@/lib/actions/esign";
import { requireWorkspace } from "@/lib/auth";
import { categoryLabel, TEMPLATE_CATEGORIES } from "@/lib/leases/template";
import { hasOwnerDocsAck } from "@/lib/owner-docs-ack";

export default function TemplatesPage({ searchParams }: PageProps<"/app/templates">) {
  return (
    <>
      <PageHeader title="Your templates" description="Write and keep as many templates as you need: leases, renewals, addenda, terminations, notices and letters. Skip can help you draft them." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Templates searchParams={searchParams} /></Suspense>
    </>
  );
}

async function Templates({ searchParams }: { searchParams: PageProps<"/app/templates">["searchParams"] }) {
  const { id } = await searchParams;
  const { supabase, user } = await requireWorkspace();
  if (!(await hasOwnerDocsAck(supabase, user.id))) return <OwnerDocsAckCard />;
  const { data } = await supabase.from("lease_templates")
    .select("id, name, category, state, description, body, ai_assisted, updated_at").is("archived_at", null).order("name");
  const all = data ?? [];
  const editing = all.find((t) => t.id === id);
  const order = TEMPLATE_CATEGORIES.map(([k]) => k as string);
  const sorted = [...all].sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || a.name.localeCompare(b.name));
  return (
    <>
      <OwnerDocsReminder />
      <div className="grid gap-6 lg:grid-cols-5">
        <Card title="Templates" className="lg:col-span-2">
          <Table head={["Name", "Type", ""]} empty={!all.length && <EmptyState>None yet. Write your first one, or ask Skip to draft it.</EmptyState>}>
            {sorted.map((t) => (
              <tr key={t.id} className={t.id === editing?.id ? "bg-brand-50 dark:bg-zinc-900" : undefined}>
                <Td>
                  <Link className="font-medium hover:underline" href={`/app/templates?id=${t.id}`}>{t.name}</Link>
                  <div className="text-xs text-zinc-500">{[t.state ?? "Any state", t.description].filter(Boolean).join(" · ")}</div>
                </Td>
                <Td><span className="whitespace-nowrap">{categoryLabel(t.category)}</span>{t.ai_assisted && <> <Badge>Skip-assisted</Badge></>}</Td>
                <Td className="text-right"><RemoveButton action={archiveTemplate} id={t.id} label={t.name} /></Td>
              </tr>
            ))}
          </Table>
          {editing && <p className="mt-4 text-sm"><Link className="text-brand-700 hover:underline" href="/app/templates">+ New template</Link></p>}
          <p className="mt-4 text-sm"><Link className="text-brand-700 hover:underline" href="/app/forms">Create a document from a template →</Link></p>
        </Card>
        <Card title={editing ? `Edit ${editing.name}` : "New template"} className="lg:col-span-3">
          <TemplateEditor key={editing?.id ?? "new"} template={editing} states={US_STATES} />
        </Card>
      </div>
    </>
  );
}
