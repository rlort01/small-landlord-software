import { Suspense } from "react";
import { ImportWizard } from "@/components/import-wizard";
import { PageHeader } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { todayIso } from "@/lib/format";

export default function ImportPage() {
  return (
    <>
      <PageHeader
        title="Import from another tool"
        description="Bring your properties, units, tenants and leases over from TurboTenant, RentRedi, Avail or a spreadsheet. Nothing is saved until you check the preview and press Import."
      />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Wizard /></Suspense>
    </>
  );
}

async function Wizard() {
  const { supabase, workspace } = await requireWorkspace();
  const { data } = await supabase.from("entities").select("id, name").is("archived_at", null).order("name");
  const today = todayIso(workspace.time_zone);
  const [y, m] = today.split("-").map(Number);
  const months = [0, 1].map((add) => {
    const d = new Date(Date.UTC(y, m - 1 + add, 1));
    return { value: d.toISOString().slice(0, 7), label: d.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) };
  });
  return <ImportWizard entities={data ?? []} months={months} />;
}
