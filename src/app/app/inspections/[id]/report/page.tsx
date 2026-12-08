import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "@/components/print-button";
import { shortDate } from "@/lib/format";
import { CONDITIONS, INSPECTION_KINDS, summarize } from "@/lib/inspections";
import { loadInspection } from "@/lib/inspections-db";

export default function ReportPage({ params }: PageProps<"/app/inspections/[id]/report">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Report params={params} />
    </Suspense>
  );
}

const conditionClass: Record<string, string> = {
  good: "text-brand-800", fair: "text-amber-700", poor: "text-orange-700", damaged: "font-semibold text-red-700", na: "text-zinc-500",
};

async function Report({ params }: { params: PageProps<"/app/inspections/[id]/report">["params"] }) {
  const { id } = await params;
  const data = await loadInspection(id);
  if (!data) notFound();
  const { insp, items, photos, tenants } = data;
  const p = insp.properties;
  const s = summarize(items);
  const areas = [...new Set(items.map((i) => i.area))];
  const general = photos.filter((x) => !x.item_id && x.url);

  return (
    <article className="mx-auto max-w-3xl bg-white text-zinc-900 print:max-w-none">
      <div className="mb-4 flex items-center justify-between print:hidden">
        <Link href={`/app/inspections/${insp.id}`} className="text-sm text-brand-700 hover:underline">← Back to inspection</Link>
        <PrintButton />
      </div>
      <header className="border-b border-zinc-300 pb-4">
        <h1 className="text-2xl font-semibold">{INSPECTION_KINDS[insp.kind]} inspection report</h1>
        <p className="mt-1 text-sm">
          {p?.name}{insp.units ? ` · Unit ${insp.units.label}` : ""}<br />
          {p ? `${p.address_line1}${p.address_line2 ? `, ${p.address_line2}` : ""}, ${p.city}, ${p.state} ${p.postal_code}` : ""}
        </p>
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
          <div><dt className="text-xs uppercase text-zinc-500">Date</dt><dd>{shortDate(insp.inspection_date)}</dd></div>
          <div><dt className="text-xs uppercase text-zinc-500">Inspector</dt><dd>{insp.inspector_name || "—"}</dd></div>
          <div><dt className="text-xs uppercase text-zinc-500">Tenant</dt><dd>{tenants.join(", ") || "—"}{insp.tenant_present ? " (present)" : ""}</dd></div>
          <div><dt className="text-xs uppercase text-zinc-500">Result</dt><dd>{s.done}/{s.total} checked · {s.issues} issue{s.issues === 1 ? "" : "s"}</dd></div>
        </dl>
        {insp.status !== "completed" && <p className="mt-2 text-sm text-amber-700">Draft: this inspection is still in progress.</p>}
      </header>

      {insp.notes && <section className="mt-4"><h2 className="font-semibold">Notes</h2><p className="mt-1 whitespace-pre-wrap text-sm">{insp.notes}</p></section>}

      {areas.map((area) => (
        <section key={area} className="mt-6 break-inside-avoid-page">
          <h2 className="border-b border-zinc-200 pb-1 font-semibold">{area}</h2>
          <table className="mt-2 w-full text-left text-sm">
            <tbody className="divide-y divide-zinc-100">
              {items.filter((i) => i.area === area).map((i) => {
                const pics = photos.filter((x) => x.item_id === i.id && x.url);
                return (
                  <tr key={i.id} className="break-inside-avoid align-top">
                    <td className="w-1/3 py-1.5 pr-3">{i.item}</td>
                    <td className={`w-24 py-1.5 pr-3 ${i.condition ? conditionClass[i.condition] : "text-zinc-400"}`}>{i.condition ? CONDITIONS[i.condition] : "Not checked"}</td>
                    <td className="py-1.5">
                      {i.notes && <p className="whitespace-pre-wrap">{i.notes}</p>}
                      {pics.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-2">
                          {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URLs from private storage */}
                          {pics.map((x) => <img key={x.id} src={x.url!} alt={`${area}: ${i.item}`} className="h-28 w-28 rounded border border-zinc-200 object-cover" />)}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ))}

      {general.length > 0 && (
        <section className="mt-6">
          <h2 className="border-b border-zinc-200 pb-1 font-semibold">General photos</h2>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URLs from private storage */}
            {general.map((x) => <img key={x.id} src={x.url!} alt="Inspection photo" className="aspect-square w-full rounded border border-zinc-200 object-cover" />)}
          </div>
        </section>
      )}

      <section className="mt-10 grid grid-cols-1 gap-8 text-sm sm:grid-cols-2 break-inside-avoid">
        {["Owner or agent", "Tenant"].map((who) => (
          <div key={who}>
            <div className="h-10 border-b border-zinc-400" />
            <p className="mt-1 text-zinc-600">{who} signature and date</p>
          </div>
        ))}
      </section>
    </article>
  );
}
