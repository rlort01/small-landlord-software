import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card, EmptyState, Field, Input, PageHeader, Table, Td } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { createTenant } from "@/lib/actions/portfolio";

export default function TenantsPage() {
  return (
    <>
      <PageHeader title="Tenants" />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="All tenants" className="lg:col-span-2">
          <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><TenantList /></Suspense>
        </Card>
        <Card title="Add a tenant">
          <ActionForm action={createTenant} submitLabel="Add tenant">
            <div className="grid grid-cols-2 gap-3">
              <Field label="First name"><Input name="first_name" required maxLength={80} /></Field>
              <Field label="Last name"><Input name="last_name" required maxLength={80} /></Field>
            </div>
            <Field label="Email"><Input name="email" type="email" maxLength={200} /></Field>
            <Field label="Phone"><Input name="phone" type="tel" maxLength={30} /></Field>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}

async function TenantList() {
  const { supabase } = await requireWorkspace();
  const { data, error } = await supabase
    .from("tenants")
    .select("id, first_name, last_name, email, phone")
    .order("last_name");
  if (error) throw new Error(error.message);
  return (
    <Table head={["Name", "Email", "Phone"]} empty={!data?.length && <EmptyState>No tenants yet.</EmptyState>}>
      {(data ?? []).map((t) => (
        <tr key={t.id}>
          <Td className="font-medium"><Link className="hover:underline" href={`/app/tenants/${t.id}`}>{t.first_name} {t.last_name}</Link></Td>
          <Td>{t.email ?? "—"}</Td>
          <Td>{t.phone ?? "—"}</Td>
        </tr>
      ))}
    </Table>
  );
}
